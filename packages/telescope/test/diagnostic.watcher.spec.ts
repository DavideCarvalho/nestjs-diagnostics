import {
  claimDiagnostics,
  emit,
  getChannel,
  resetRegistry,
  setContextAccessor,
  trace,
} from '@dudousxd/nestjs-diagnostics';
import { collectWatcherEntries } from '@dudousxd/nestjs-telescope-testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildDiagnosticEntry,
  buildDiagnosticSpanEntry,
  type DiagnosticEntryContent,
  type DiagnosticSpanEntryContent,
  DiagnosticWatcher,
  isDiagnosticEvent,
  isSpanEvent,
} from '../src/diagnostic.watcher.js';

describe('DiagnosticWatcher', () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    resetRegistry();
    setContextAccessor(null);
  });
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    setContextAccessor(null);
  });

  it('records a diagnostic entry per emitted event with payload + tags', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('billing', 'invoice-paid', { invoiceId: 'inv_123', amount: 4200 });

    expect(recorded).toHaveLength(1);
    const input = recorded[0];
    expect(input?.type).toBe('diagnostic');
    expect(input?.familyHash).toBe('billing:invoice-paid');
    expect(input?.tags).toEqual(['lib:billing', 'event:invoice-paid']);
    expect(input?.content).toMatchObject<DiagnosticEntryContent>({
      lib: 'billing',
      event: 'invoice-paid',
      ts: expect.any(Number),
      traceId: null,
      payload: { invoiceId: 'inv_123', amount: 4200 },
    });
  });

  it('carries the envelope traceId into content + a trace tag', async () => {
    setContextAccessor({
      traceId: () => 'trace-xyz',
      tenantId: () => undefined,
      userRef: () => undefined,
      get: () => undefined,
    });
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('audit', 'login', { userId: 7 });

    const input = recorded[0];
    expect((input!.content as DiagnosticEntryContent).traceId).toBe('trace-xyz');
    expect(input?.tags).toContain('trace:trace-xyz');
  });

  it('auto-subscribes to channels registered AFTER register (future channels)', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    // This lib's channel did not exist when the watcher registered.
    emit('jobs', 'completed', { id: 'j1' });

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.familyHash).toBe('jobs:completed');
  });

  it('subscribes to channels that already existed at register time', async () => {
    // Touch a channel before the watcher registers, but emit while listening.
    emit('cache', 'evicted', { key: 'a' }); // registers aviary:cache:evicted (no subscriber yet)

    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('cache', 'evicted', { key: 'b' });

    expect(recorded).toHaveLength(1);
    expect((recorded[0]!.content as DiagnosticEntryContent).payload).toEqual({ key: 'b' });
  });

  it('records the envelope schema version (v) when present', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('billing', 'invoice-paid', { ok: true });

    const content = recorded[0]!.content as DiagnosticEntryContent;
    expect(content.v).toBe(1);
  });

  it('tolerates a legacy envelope without v (records v as null)', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    // Simulate an already-published emitter that predates schema versioning:
    // register the channel (so the watcher auto-subscribes), then publish a raw
    // envelope with no `v` field directly on it.
    const channel = getChannel('legacy', 'event');
    channel.publish({
      ts: Date.now(),
      lib: 'legacy',
      event: 'event',
      payload: { ok: true },
    });

    expect(recorded).toHaveLength(1);
    const content = recorded[0]!.content as DiagnosticEntryContent;
    expect(content.lib).toBe('legacy');
    expect(content.v).toBeNull();
  });

  it('isDiagnosticEvent accepts envelopes with and without v', () => {
    const base = { ts: 1, lib: 'a', event: 'b', payload: {} };
    expect(isDiagnosticEvent(base)).toBe(true);
    expect(isDiagnosticEvent({ ...base, v: 1 })).toBe(true);
    // A malformed v (non-number) is rejected.
    expect(isDiagnosticEvent({ ...base, v: 'nope' })).toBe(false);
  });

  it('buildDiagnosticEntry maps v through, defaulting absent v to null', () => {
    const withV = buildDiagnosticEntry({ v: 2, ts: 1, lib: 'a', event: 'b', payload: {} });
    expect((withV.content as DiagnosticEntryContent).v).toBe(2);
    const withoutV = buildDiagnosticEntry({ ts: 1, lib: 'a', event: 'b', payload: {} });
    expect((withoutV.content as DiagnosticEntryContent).v).toBeNull();
  });

  it('carries durationMs from DiagnosticEvent into RecordInput when present', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('ai', 'chat-request', { model: 'gpt-4o' }, { durationMs: 7 });

    expect(recorded[0]?.durationMs).toBe(7);
  });

  it('leaves durationMs undefined on RecordInput when not provided', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('ai', 'chat-request', { model: 'gpt-4o' });

    expect(recorded[0]?.durationMs).toBeUndefined();
  });

  it('tags an event that names its app with app:<name> and records it in content', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('durable', 'run.failed', { runId: 'r1' }, { app: 'tenant-a', traceId: 't-1' });
    emit('durable', 'run.failed', { runId: 'r2' });

    expect(recorded).toHaveLength(2);
    expect(recorded[0]!.tags).toEqual([
      'lib:durable',
      'event:run.failed',
      'trace:t-1',
      'app:tenant-a',
    ]);
    expect((recorded[0]!.content as DiagnosticEntryContent).app).toBe('tenant-a');
    expect(recorded[1]!.tags).toEqual(['lib:durable', 'event:run.failed']);
    expect('app' in (recorded[1]!.content as object)).toBe(false);
  });

  it('buildDiagnosticEntry passes durationMs from envelope to RecordInput', () => {
    const withDuration = buildDiagnosticEntry({
      ts: 1,
      lib: 'ai',
      event: 'chat-request',
      payload: {},
      durationMs: 7,
    });
    expect(withDuration.durationMs).toBe(7);

    const withoutDuration = buildDiagnosticEntry({
      ts: 1,
      lib: 'ai',
      event: 'chat-request',
      payload: {},
    });
    expect(withoutDuration.durationMs).toBeUndefined();
  });

  it('skips events whose lib:event is in the exclude set', async () => {
    const watcher = new DiagnosticWatcher({ exclude: ['media:upload.progress'] });
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('media', 'upload.progress', { offset: 1024 });
    emit('media', 'upload.progress', { offset: 2048 });

    expect(recorded).toHaveLength(0);
  });

  it('records sibling events on an excluded lib (only the muted event is dropped)', async () => {
    const watcher = new DiagnosticWatcher({ exclude: ['media:upload.progress'] });
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('media', 'upload.progress', { offset: 1024 }); // muted
    emit('media', 'upload.complete', { id: 'u1' }); // kept

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.familyHash).toBe('media:upload.complete');
  });

  it('leaves an excluded event unsubscribed, so emitting it stays free', async () => {
    getChannel('media', 'upload.progress');
    const watcher = new DiagnosticWatcher({ exclude: ['media:upload.progress', 'media:late'] });
    await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('media', 'late', {});
    emit('media', 'upload.done', {});
    expect(getChannel('media', 'upload.progress').hasSubscribers).toBe(false);
    expect(getChannel('media', 'late').hasSubscribers).toBe(false);
    expect(getChannel('media', 'upload.done').hasSubscribers).toBe(true);
  });

  it('records everything when no exclude set is configured', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('media', 'upload.progress', { offset: 1024 });

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.familyHash).toBe('media:upload.progress');
  });

  it('cleanup() unsubscribes so later events are ignored', async () => {
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    watcher.cleanup();

    emit('billing', 'invoice-paid', {});

    expect(recorded).toHaveLength(0);
  });

  it('skips a claimed lib:event by default (a lib-specific watcher already records it)', async () => {
    const release = claimDiagnostics('agent', ['chat-request']);
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => {
      watcher.cleanup();
      release();
    };

    emit('agent', 'chat-request', { model: 'gpt-4o' });

    expect(recorded).toHaveLength(0);
  });

  it('records a claimed lib:event when recordClaimed: true is set', async () => {
    const release = claimDiagnostics('agent', ['chat-request']);
    const watcher = new DiagnosticWatcher({ recordClaimed: true });
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => {
      watcher.cleanup();
      release();
    };

    emit('agent', 'chat-request', { model: 'gpt-4o' });

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.familyHash).toBe('agent:chat-request');
  });

  it('manual exclude still wins independently of claim status', async () => {
    const release = claimDiagnostics('agent', ['chat-request']);
    // recordClaimed: true would otherwise record it, but exclude mutes it outright.
    const watcher = new DiagnosticWatcher({
      recordClaimed: true,
      exclude: ['agent:chat-request'],
    });
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => {
      watcher.cleanup();
      release();
    };

    emit('agent', 'chat-request', { model: 'gpt-4o' });

    expect(recorded).toHaveLength(0);
  });

  it('leaves unclaimed lib:event keys unaffected', async () => {
    const release = claimDiagnostics('agent', ['chat-request']);
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => {
      watcher.cleanup();
      release();
    };

    // Sibling event on the same lib, never claimed.
    emit('agent', 'tool-call', { tool: 'search' });

    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.familyHash).toBe('agent:tool-call');
  });

  it('un-claiming (release) makes the watcher record the event again', async () => {
    const release = claimDiagnostics('agent', ['chat-request']);
    const watcher = new DiagnosticWatcher();
    const { recorded } = await collectWatcherEntries(watcher);
    cleanup = () => watcher.cleanup();

    emit('agent', 'chat-request', { model: 'gpt-4o' }); // claimed → skipped
    release();
    emit('agent', 'chat-request', { model: 'gpt-4o' }); // unclaimed → recorded

    expect(recorded).toHaveLength(1);
  });

  // ── Span recording (trace()) — GAP 1 fix ──────────────────────────────────

  describe('span recording (trace())', () => {
    it('records exactly one entry for a completed sync span, with traceId/durationMs/startedAt', async () => {
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      const result = trace(
        'checkout',
        'price',
        () => 42,
        { sku: 'abc' },
        { traceId: 'trace-span-1' },
      );

      expect(result).toBe(42);
      // ONE entry — not one per phase (start/end would double-count).
      expect(recorded).toHaveLength(1);
      const input = recorded[0] as RecordInput;
      expect(input.type).toBe('diagnostic');
      expect(input.familyHash).toBe('checkout:price');
      expect(input.tags).toEqual(
        expect.arrayContaining(['lib:checkout', 'event:price', 'kind:span', 'trace:trace-span-1']),
      );
      expect(input.traceId).toBe('trace-span-1');
      expect(typeof input.durationMs).toBe('number');
      expect(input.startedAt).toBeInstanceOf(Date);
      const content = input.content as DiagnosticSpanEntryContent;
      expect(content.lib).toBe('checkout');
      expect(content.event).toBe('price');
      expect(content.phase).toBe('end');
      expect(content.result).toBe(42);
      expect(content.traceId).toBe('trace-span-1');
    });

    it('records exactly one entry for a completed async span (asyncEnd), not one per end + asyncEnd', async () => {
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      const result = await trace(
        'billing',
        'charge',
        async () => 'ok',
        { amount: 10 },
        { traceId: 'trace-async-1' },
      );

      expect(result).toBe('ok');
      // The premature `end` (sync-portion-complete, no `result` key) must NOT
      // also produce an entry — only the real `asyncEnd` terminal does.
      expect(recorded).toHaveLength(1);
      const content = recorded[0]!.content as DiagnosticSpanEntryContent;
      expect(content.phase).toBe('asyncEnd');
      expect(content.result).toBe('ok');
      expect(recorded[0]?.traceId).toBe('trace-async-1');
    });

    it('carries the error on a sync span that throws', async () => {
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      expect(() =>
        trace(
          'risky',
          'op',
          () => {
            throw new Error('boom');
          },
          {},
          { traceId: 'trace-err-1' },
        ),
      ).toThrow('boom');

      expect(recorded).toHaveLength(1);
      const content = recorded[0]!.content as DiagnosticSpanEntryContent;
      expect(content.phase).toBe('error');
      expect(content.error).toBeInstanceOf(Error);
      expect((content.error as Error).message).toBe('boom');
      expect(recorded[0]?.traceId).toBe('trace-err-1');
    });

    it('carries the error on an async span that rejects, with exactly one entry', async () => {
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      await expect(
        trace('risky', 'async-op', () => Promise.reject(new Error('async boom')), {}),
      ).rejects.toThrow('async boom');

      expect(recorded).toHaveLength(1);
      const content = recorded[0]!.content as DiagnosticSpanEntryContent;
      expect(content.phase).toBe('error');
      expect((content.error as Error).message).toBe('async boom');
    });

    it("omits RecordInput.traceId when the span carries none (ambient enrichment stays the Recorder's job)", async () => {
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      trace('quiet', 'op', () => 1, {});

      expect(recorded).toHaveLength(1);
      const input = recorded[0] as RecordInput;
      expect('traceId' in input).toBe(false);
      expect((input.content as DiagnosticSpanEntryContent).traceId).toBeNull();
    });

    it('skips a claimed span lib:event by default (same claim registry as point traffic)', async () => {
      const release = claimDiagnostics('agent', ['step']);
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => {
        watcher.cleanup();
        release();
      };

      trace('agent', 'step', () => 1, {});

      expect(recorded).toHaveLength(0);
    });

    it('records a claimed span lib:event when recordClaimed: true is set', async () => {
      const release = claimDiagnostics('agent', ['step']);
      const watcher = new DiagnosticWatcher({ recordClaimed: true });
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => {
        watcher.cleanup();
        release();
      };

      trace('agent', 'step', () => 1, {});

      expect(recorded).toHaveLength(1);
    });

    it('skips excluded span lib:event keys, same as point traffic', async () => {
      const watcher = new DiagnosticWatcher({ exclude: ['noisy:tick'] });
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      trace('noisy', 'tick', () => 1, {});

      expect(recorded).toHaveLength(0);
    });

    it('auto-subscribes span traffic for a (lib, event) first traced AFTER register (future channels)', async () => {
      const watcher = new DiagnosticWatcher();
      const { recorded } = await collectWatcherEntries(watcher);
      cleanup = () => watcher.cleanup();

      // This lib's span channels did not exist when the watcher registered.
      trace('newlib', 'newop', () => 'first-trace', {});

      expect(recorded).toHaveLength(1);
      expect(recorded[0]?.familyHash).toBe('newlib:newop');
    });

    it('isSpanEvent accepts a well-formed span envelope and rejects malformed ones', () => {
      const base = { ts: 1, lib: 'a', event: 'b', phase: 'end', spanId: 's1' };
      expect(isSpanEvent(base)).toBe(true);
      expect(isSpanEvent({ ...base, v: 1 })).toBe(true);
      expect(isSpanEvent({ ...base, phase: 'not-a-phase' })).toBe(false);
      expect(isSpanEvent({ ...base, spanId: 42 })).toBe(false);
      expect(isSpanEvent(null)).toBe(false);
    });

    it('buildDiagnosticSpanEntry derives startedAt from terminal ts minus durationMs', () => {
      const entry = buildDiagnosticSpanEntry({
        v: 1,
        ts: 1_000,
        lib: 'a',
        event: 'b',
        phase: 'end',
        spanId: 's1',
        traceId: 't1',
        result: 'r',
        durationMs: 40,
      });
      expect(entry.startedAt).toEqual(new Date(960));
      expect(entry.durationMs).toBe(40);
      expect(entry.traceId).toBe('t1');
      expect((entry.content as DiagnosticSpanEntryContent).result).toBe('r');
    });

    it('buildDiagnosticSpanEntry falls back startedAt to ts when durationMs is absent', () => {
      const entry = buildDiagnosticSpanEntry({
        ts: 1_000,
        lib: 'a',
        event: 'b',
        phase: 'error',
        spanId: 's2',
        error: new Error('x'),
      });
      expect(entry.startedAt).toEqual(new Date(1_000));
      expect(entry.durationMs).toBeUndefined();
    });
  });
});
