import { randomUUID } from 'node:crypto';
import { CHANNEL_PREFIX, channelName, getChannel } from './channel.js';
import { onChannelRegistered, registeredChannels } from './registry.js';
import { publishRelayed } from './relayed.js';
import type { DiagnosticEvent } from './types.js';

/** The minimal Redis pub/sub surface the relay uses. An ioredis instance satisfies it structurally. */
export interface RedisLike {
  publish(channel: string, message: string): unknown;
  subscribe(channel: string, callback?: (err: Error | null, count: number) => void): unknown;
  on(event: 'message', listener: (channel: string, message: string) => void): unknown;
  removeListener(event: 'message', listener: (channel: string, message: string) => void): unknown;
  unsubscribe(channel: string): unknown;
}

export interface ChannelRef {
  lib: string;
  event: string;
}

export interface DiagnosticsRedisRelayOptions {
  /** Publisher connection. */
  pub: RedisLike;
  /**
   * Subscriber connection (separate from `pub`). For ioredis: `const sub = pub.duplicate()`.
   * Required unless `receive` is `false`.
   */
  sub?: RedisLike;
  /**
   * Re-emit events other processes forward onto this process's bus. Default `true`; `false` makes
   * a publish-only relay that never subscribes (a `role: 'api'` process).
   */
  receive?: boolean;
  /** Forward every event of these libs (current + future channels). */
  libs?: string[];
  /** Forward these exact channels, in addition to `libs`. */
  channels?: ChannelRef[];
  /** Forward EVERY aviary channel (current + future). Overrides `libs`/`channels`. Default false. */
  all?: boolean;
  /** Redis channel to relay on. Default 'aviary:diagnostics:relay'. */
  redisChannel?: string;
  /** Unique id for THIS process, for echo suppression. Default a random id. */
  nodeId?: string;
}

const DEFAULT_REDIS_CHANNEL = 'aviary:diagnostics:relay';

/**
 * A batch is split past this many characters of envelopes. Redis disconnects a pub/sub client
 * whose output buffer passes 32 MB by default, so a burst must not become one huge message.
 */
const MAX_MESSAGE_CHARS = 1024 * 1024;

/** Strip the `aviary:` prefix and split on the FIRST colon — the event segment may contain dots
 *  (e.g. `durable:run.failed`), but the lib/event boundary is the first colon after the prefix. */
function parseChannelName(name: string): ChannelRef | null {
  const prefix = `${CHANNEL_PREFIX}:`;
  if (!name.startsWith(prefix)) return null;
  const rest = name.slice(prefix.length);
  const idx = rest.indexOf(':');
  if (idx <= 0 || idx === rest.length - 1) return null;
  return { lib: rest.slice(0, idx), event: rest.slice(idx + 1) };
}

/**
 * Relay diagnostics events across processes over Redis pub/sub. The envelope crosses as JSON with
 * its `id` intact, and the re-emitted copy is marked as relayed (see {@link publishRelayed}). Forwards selected local
 * `aviary:<lib>:<event>` channels to Redis and re-emits Redis-received events onto the local bus, so
 * `@OnDiagnostic` handlers / `getChannel(...).subscribe(...)` fire cross-process. Loop-safe via nodeId
 * echo suppression and a re-emit guard. Never throws into `emit()` or the Redis handler. Does NOT
 * close the `pub`/`sub` connections — the caller owns them.
 *
 * Forwarding happens off the emitter's call stack: selected events are queued and, once per event
 * loop turn, serialized and published in emit order as ONE Redis message, `{ node, envs }`, split
 * past about 1 MB. A relay also receives the `{ node, env }` messages of versions before batching;
 * those versions ignore `{ node, envs }`, so upgrade receivers before publishers.
 *
 * @returns a teardown that publishes any queued events, then removes all local subscriptions and
 *   the Redis message handler.
 */
export function createDiagnosticsRedisRelay(options: DiagnosticsRedisRelayOptions): () => void {
  const { pub } = options;
  const sub = options.receive === false ? undefined : options.sub;
  if (options.receive !== false && sub === undefined) {
    throw new Error(
      '@dudousxd/nestjs-diagnostics: the Redis relay needs a `sub` connection, or `receive: false` for a publish-only relay',
    );
  }
  const redisChannel = options.redisChannel ?? DEFAULT_REDIS_CHANNEL;
  const nodeId = options.nodeId ?? randomUUID();
  const forwardAll = options.all === true;
  const libs = options.libs ?? [];
  const exact = options.channels ?? [];

  const subscriptions: Array<{ ref: ChannelRef; listener: (msg: unknown) => void }> = [];
  const subscribed = new Set<string>();
  const reEmitting = new WeakSet<object>();

  const pending: object[] = [];
  let scheduled: ReturnType<typeof setImmediate> | null = null;

  // `node` comes first, so a relay recognizes its own echo by this prefix without parsing it.
  const echoPrefix = `{"node":${JSON.stringify(nodeId)},`;

  const publishBatch = (batch: string[]): void => {
    try {
      const sent = pub.publish(redisChannel, `${echoPrefix}"envs":[${batch.join(',')}]}`);
      // ioredis rejects when the connection is down: that must not become an unhandled rejection.
      if (sent instanceof Promise) sent.catch(() => {});
    } catch {
      // a failing publish drops only its own batch
    }
  };

  const flush = (): void => {
    if (scheduled !== null) {
      clearImmediate(scheduled);
      scheduled = null;
    }
    let batch: string[] = [];
    let size = 0;
    for (const env of pending.splice(0)) {
      let json: string | undefined;
      try {
        json = JSON.stringify(env);
      } catch {
        // an unserializable event is dropped without affecting the rest of the batch
      }
      if (json === undefined) continue;
      if (batch.length > 0 && size + json.length > MAX_MESSAGE_CHARS) {
        publishBatch(batch);
        batch = [];
        size = 0;
      }
      batch.push(json);
      size += json.length;
    }
    if (batch.length > 0) publishBatch(batch);
  };

  const forward = (msg: unknown): void => {
    if (typeof msg !== 'object' || msg === null) return;
    if (reEmitting.has(msg)) return; // a re-emitted remote event — do not send it back
    pending.push(msg);
    scheduled ??= setImmediate(flush);
  };

  const subscribeRef = (ref: ChannelRef): void => {
    const name = channelName(ref.lib, ref.event);
    if (subscribed.has(name)) return;
    getChannel(ref.lib, ref.event).subscribe(forward);
    subscribed.add(name);
    subscriptions.push({ ref, listener: forward });
  };

  const wildcardMatches = (name: string): boolean => {
    if (forwardAll) return name.startsWith(`${CHANNEL_PREFIX}:`);
    return libs.some((lib) => name.startsWith(`${CHANNEL_PREFIX}:${lib}:`));
  };

  for (const ref of exact) subscribeRef(ref);

  const hasWildcard = forwardAll || libs.length > 0;
  if (hasWildcard) {
    for (const name of registeredChannels()) {
      if (wildcardMatches(name)) {
        const ref = parseChannelName(name);
        if (ref) subscribeRef(ref);
      }
    }
  }
  const offRegistered = hasWildcard
    ? onChannelRegistered((name) => {
        if (wildcardMatches(name)) {
          const ref = parseChannelName(name);
          if (ref) subscribeRef(ref);
        }
      })
    : null;

  const reEmit = (env: DiagnosticEvent | null | undefined): void => {
    if (!env || typeof env.lib !== 'string' || typeof env.event !== 'string') return;
    reEmitting.add(env);
    try {
      publishRelayed(env, () => getChannel(env.lib, env.event).publish(env));
    } catch {
      // a local subscriber threw — never propagate into the message handler
    } finally {
      reEmitting.delete(env);
    }
  };

  const onMessage = (channel: string, raw: string): void => {
    if (channel !== redisChannel || raw.startsWith(echoPrefix)) return;
    let parsed: { node?: unknown; env?: DiagnosticEvent; envs?: unknown } | null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return; // ignore malformed
    }
    if (parsed === null || parsed.node === nodeId) return; // our own echo
    if (Array.isArray(parsed.envs)) {
      for (const env of parsed.envs) reEmit(env);
    } else {
      reEmit(parsed.env);
    }
  };

  sub?.subscribe(redisChannel);
  sub?.on('message', onMessage);

  return () => {
    flush();
    for (const { ref, listener } of subscriptions) {
      getChannel(ref.lib, ref.event).unsubscribe(listener);
    }
    subscriptions.length = 0;
    subscribed.clear();
    offRegistered?.();
    sub?.removeListener('message', onMessage);
    sub?.unsubscribe(redisChannel);
  };
}
