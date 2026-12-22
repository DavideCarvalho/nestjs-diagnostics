import { randomUUID } from 'node:crypto';
import { CHANNEL_PREFIX, channelName, getChannel } from './channel.js';
import { onChannelRegistered, registeredChannels } from './registry.js';
import { publishRelayed } from './relayed.js';
import type { DiagnosticEvent } from './types.js';

/** The minimal Redis pub/sub surface the relay uses. An ioredis instance satisfies it structurally. */
export interface RedisLike {
  publish(channel: string, message: string): unknown;
  /** When present, a tick's forwarded events go out as one pipeline instead of one round trip each. */
  pipeline?(): RedisPipelineLike;
  subscribe(channel: string, callback?: (err: Error | null, count: number) => void): unknown;
  on(event: 'message', listener: (channel: string, message: string) => void): unknown;
  removeListener(event: 'message', listener: (channel: string, message: string) => void): unknown;
  unsubscribe(channel: string): unknown;
}

/** The slice of an ioredis pipeline the relay uses to batch publishes. */
export interface RedisPipelineLike {
  publish(channel: string, message: string): unknown;
  exec(): unknown;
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

/** ioredis rejects when the connection is down: that must not become an unhandled rejection. */
function ignoreRejection(sent: unknown): void {
  if (sent instanceof Promise) sent.catch(() => {});
}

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
 * loop turn, serialized and published in emit order (one Redis message per event, sent as a single
 * pipeline when `pub` supports it).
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

  const publishOne = (message: string): void => {
    try {
      ignoreRejection(pub.publish(redisChannel, message));
    } catch {
      // a failing publish drops only its own event
    }
  };

  const flush = (): void => {
    if (scheduled !== null) {
      clearImmediate(scheduled);
      scheduled = null;
    }
    if (pending.length === 0) return;
    const messages: string[] = [];
    for (const env of pending.splice(0)) {
      try {
        messages.push(JSON.stringify({ node: nodeId, env }));
      } catch {
        // an unserializable event is dropped without affecting the rest of the batch
      }
    }
    if (messages.length > 1 && typeof pub.pipeline === 'function') {
      try {
        const pipeline = pub.pipeline();
        for (const message of messages) pipeline.publish(redisChannel, message);
        ignoreRejection(pipeline.exec());
      } catch {
        // never throw out of the flush
      }
      return;
    }
    for (const message of messages) publishOne(message);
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

  // Redis sends every message back to the process that published it. `flush` writes `node`
  // first, so an echo is recognized by its prefix, before paying to parse the whole envelope.
  const echoPrefix = `{"node":${JSON.stringify(nodeId)},`;

  const onMessage = (channel: string, raw: string): void => {
    if (channel !== redisChannel || raw.startsWith(echoPrefix)) return;
    let parsed: { node?: unknown; env?: DiagnosticEvent };
    try {
      parsed = JSON.parse(raw) as { node?: unknown; env?: DiagnosticEvent };
    } catch {
      return; // ignore malformed
    }
    if (parsed.node === nodeId) return; // our own echo
    const env = parsed.env;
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

  // Not swallowed in silence: a relay that could not subscribe receives nothing from other nodes.
  const subscribing = sub?.subscribe(redisChannel);
  if (subscribing instanceof Promise) {
    subscribing.catch((error: unknown) => {
      process.emitWarning(
        `nestjs-diagnostics: the Redis relay could not subscribe to "${redisChannel}" and will not receive events: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }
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
    ignoreRejection(sub?.unsubscribe(redisChannel));
  };
}
