import 'reflect-metadata';
import diagnostics_channel from 'node:diagnostics_channel';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDiagnosticsRedisRelay,
  type DiagnosticEvent,
  emit,
  getChannel,
  resetRegistry,
  type SpanEvent,
  trace,
  traceChannelNames,
} from '../src/index.js';
import { DiagnosticsModule, OnDiagnostic } from '../src/nestjs/index.js';
import { FakeHub, FakeRedis } from './fake-redis.js';

const cleanups: Array<() => unknown> = [];
beforeEach(() => resetRegistry());
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function listen(name: string): SpanEvent[] {
  const seen: SpanEvent[] = [];
  const listener = (message: unknown) => seen.push(message as SpanEvent);
  diagnostics_channel.subscribe(name, listener);
  cleanups.push(() => diagnostics_channel.unsubscribe(name, listener));
  return seen;
}

describe('trace phases', () => {
  it('reads the clock once when only `start` is heard', () => {
    const started = listen(traceChannelNames('hot', 'start-only').start);
    const now = vi.spyOn(performance, 'now');
    expect(trace('hot', 'start-only', () => 7, { a: 1 })).toBe(7);
    expect(now).toHaveBeenCalledTimes(1);
    expect(started).toMatchObject([{ phase: 'start', payload: { a: 1 } }]);
  });

  it('reaches a subscriber that attaches while the operation runs', async () => {
    const names = traceChannelNames('hot', 'late');
    listen(names.start);
    let settled: SpanEvent[] = [];
    await trace('hot', 'late', async () => {
      settled = listen(names.asyncEnd);
      return 'done';
    });
    expect(settled).toMatchObject([{ phase: 'asyncEnd', result: 'done' }]);
    expect(settled[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });
});

describe('emit envelope', () => {
  it('keeps the optional keys absent, and in the same order when present', () => {
    const seen = listen('aviary:hot:shape');
    emit('hot', 'shape', 1);
    emit('hot', 'shape', 1, { app: 'acme', durationMs: 0 });
    const common = ['v', 'id', 'ts', 'lib', 'event', 'traceId', 'payload'];
    expect(seen.map((event) => Object.keys(event))).toEqual([
      common,
      [...common, 'durationMs', 'app'],
    ]);
  });
});

describe('@OnDiagnostic with a RegExp', () => {
  class Runs {
    readonly seen: string[] = [];
    @OnDiagnostic('hot', /^run\./)
    on(event: DiagnosticEvent) {
      this.seen.push(event.event);
    }
  }

  it('leaves channels the pattern does not match unsubscribed, known before or after boot', async () => {
    getChannel('hot', 'run.early');
    getChannel('hot', 'step.early');
    const app = await Test.createTestingModule({
      imports: [DiagnosticsModule.forRoot({ recent: false })],
      providers: [Runs],
    }).compile();
    await app.init();
    cleanups.push(() => app.close());

    for (const event of ['run.early', 'step.early', 'run.late', 'step.late']) emit('hot', event, 1);
    expect(app.get(Runs).seen).toEqual(['run.early', 'run.late']);
    expect(getChannel('hot', 'run.late').hasSubscribers).toBe(true);
    expect(getChannel('hot', 'step.early').hasSubscribers).toBe(false);
    expect(getChannel('hot', 'step.late').hasSubscribers).toBe(false);
  });
});

describe('Redis relay echo', () => {
  it('drops its own messages unparsed, whatever the nodeId, and still takes foreign ones', async () => {
    const hub = new FakeHub();
    const nodeId = 'a"b\\é';
    const [pub, sub] = [new FakeRedis(hub), new FakeRedis(hub)];
    cleanups.push(createDiagnosticsRedisRelay({ pub, sub, nodeId, libs: ['hot'] }));
    const seen = listen('aviary:hot:relayed');
    const parse = vi.spyOn(JSON, 'parse');

    emit('hot', 'relayed', 1);
    await new Promise((resolve) => setImmediate(resolve));
    expect(pub.publishCount).toBe(1);
    expect(parse).not.toHaveBeenCalled();

    const env = { v: 1, id: 'x', ts: 1, lib: 'hot', event: 'relayed', payload: 2 };
    // Another peer, and an echo re-serialized with its keys in another order.
    pub.publish('aviary:diagnostics:relay', JSON.stringify({ node: 'other', env }));
    pub.publish('aviary:diagnostics:relay', JSON.stringify({ env, node: nodeId }));
    expect(seen.map((event) => (event as unknown as DiagnosticEvent).payload)).toEqual([1, 2]);
  });
});
