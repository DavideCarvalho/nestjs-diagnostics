#!/usr/bin/env node
/**
 * Hot-path benchmark for the nestjs-diagnostics packages. Runs against BUILT roots, so the same
 * script measures a baseline checkout and a branch.
 *
 *   REDIS_URL=redis://127.0.0.1:6379 node bench/bench-diagnostics.mjs --base <root> --branch <root>
 *
 * Options: --rounds 5, --ms 80 (sample length), --only <text in the case name>. Every round starts one fresh process per root, in
 * alternating order. Reports CPU time per call (process.cpuUsage), median [min-max] of the rounds,
 * and envelopes built per 1000 calls (a count: each envelope takes one `randomUUID`).
 * Without REDIS_URL the relay section is skipped.
 */
import { execFileSync, fork } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
};
const ms = Number(arg('ms', 80));
const child = arg('child');
const only = arg('only', '');
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

if (arg('receiver')) {
  await receive(resolve(arg('receiver')));
  await new Promise(() => {});
}
if (child) {
  const root = resolve(child);
  const calls = await measureCalls(root);
  const relay = process.env.REDIS_URL ? await measureRelay(root) : undefined;
  console.log(`@@${JSON.stringify({ calls, relay })}`);
  process.exit(0);
}
const roots = { base: resolve(arg('base', '.')), branch: resolve(arg('branch', '.')) };
const samples = { base: [], branch: [] };
for (let round = 0; round < Number(arg('rounds', 5)); round++) {
  for (const side of round % 2 === 0 ? ['base', 'branch'] : ['branch', 'base']) {
    const args = [
      fileURLToPath(import.meta.url),
      '--child',
      roots[side],
      '--ms',
      String(ms),
      '--only',
      only,
    ];
    const out = execFileSync(process.execPath, args, { encoding: 'utf8' });
    samples[side].push(JSON.parse(out.slice(out.lastIndexOf('@@') + 2)));
  }
}
report(samples);

async function measureCalls(root) {
  let envelopes = 0;
  const realUuid = crypto.randomUUID;
  crypto.randomUUID = (...args) => {
    envelopes++;
    return realUuid(...args);
  };
  syncBuiltinESMExports();
  const load = (path) => import(pathToFileURL(join(root, path)).href);
  const from = (pkg) => createRequire(join(root, 'packages', pkg, 'package.json'));
  await import(pathToFileURL(from('core').resolve('reflect-metadata')).href);
  const {
    emit,
    trace,
    getChannel,
    traceChannelNames,
    RecentEventsBuffer,
    createDiagnosticsRedisRelay,
  } = await load('packages/core/dist/index.js');
  const { DiagnosticsModule, OnDiagnostic } = await load('packages/core/dist/nestjs/index.js');
  const { DiagnosticWatcher } = await load('packages/telescope/dist/index.js');
  const { NestFactory } = await import(pathToFileURL(from('core').resolve('@nestjs/core')).href);
  const { subscribe } = await import('node:diagnostics_channel');

  const noop = () => {};
  const payload = { invoiceId: 'inv_123', amount: 4200, currency: 'BRL', tags: ['a', 'b'] };

  class Listeners {
    exact() {}
    pattern() {}
  }
  const decorate = (key, ...on) =>
    OnDiagnostic(...on)(
      Listeners.prototype,
      key,
      Object.getOwnPropertyDescriptor(Listeners.prototype, key),
    );
  decorate('exact', 'exact', 'hit');
  decorate('pattern', 'pattern', /^run\./);
  await NestFactory.createApplicationContext(
    {
      module: class App {},
      imports: [DiagnosticsModule.forRoot({ recent: false })],
      providers: [Listeners],
    },
    { logger: false },
  );

  subscribe('aviary:sub:point', noop);
  subscribe(traceChannelNames('sub', 'start').start, noop);
  for (const phase of ['end', 'asyncEnd', 'error']) {
    subscribe(traceChannelNames('sub', 'terminal')[phase], noop);
  }
  const buffer = new RecentEventsBuffer();
  const envelope = { v: 1, id: 'x', ts: 1, lib: 'l', event: 'e', traceId: 't', payload };
  const watcher = new DiagnosticWatcher({ exclude: ['shop:progress'] });
  // Registered before the watcher, which then covers these two only.
  getChannel('shop', 'progress');
  getChannel('shop', 'paid');
  let onMessage;
  const wire = { publish: noop, subscribe: noop, on: (_event, fn) => (onMessage = fn) };
  createDiagnosticsRedisRelay({ pub: wire, sub: wire, nodeId: 'me', channels: [] });
  const echo = JSON.stringify({ node: 'me', env: envelope });
  const sync = () => 1;
  const settled = Promise.resolve(1);
  const async_ = () => settled;

  const cases = {
    'emit, no subscriber': () => emit('none', 'x', payload),
    'emit, one subscriber': () => emit('sub', 'point', payload),
    'emit with durationMs and app': () =>
      emit('sub', 'point', payload, { durationMs: 3, app: 'acme' }),
    'emit, exact @OnDiagnostic listener': () => emit('exact', 'hit', payload),
    'emit, lib with a RegExp listener, no match': () => emit('pattern', 'step.done', payload),
    'emit, lib with a RegExp listener, match': () => emit('pattern', 'run.done', payload),
    'trace, no subscriber': () => trace('none', 'x', sync, payload),
    'trace sync, only `start` subscribed': () => trace('sub', 'start', sync, payload),
    'trace sync, end/asyncEnd/error subscribed': () => trace('sub', 'terminal', sync, payload),
    'trace async, end/asyncEnd/error subscribed': () => trace('sub', 'terminal', async_, payload),
    'recent events: record one': () => buffer.push(envelope),
    'relay: receive own echo': () => onMessage('aviary:diagnostics:relay', echo),
  };
  const telescope = {
    'emit, recorded by Telescope watcher': () => emit('shop', 'paid', payload),
    'emit, muted by Telescope `exclude`': () => emit('shop', 'progress', payload),
  };

  const out = {};
  const run = async (name, fn) => {
    if (!name.includes(only)) return;
    const body = async (n) => {
      // Yields so queued promise work is paid for inside the sample.
      for (let i = 0; i < n; i++) {
        fn();
        if ((i & 1023) === 1023) await null;
      }
      await turn();
    };
    let n = 1024;
    for (;;) {
      const at = performance.now();
      await body(n);
      const took = performance.now() - at;
      if (took >= ms / 2) {
        n = Math.max(1024, Math.round((n * ms) / took));
        break;
      }
      n *= 2;
    }
    envelopes = 0;
    const cpu = process.cpuUsage();
    await body(n);
    const used = process.cpuUsage(cpu);
    out[name] = {
      ns: ((used.user + used.system) * 1000) / n,
      envelopes: Math.round((envelopes / n) * 1000),
    };
  };
  for (const [name, fn] of Object.entries(cases)) await run(name, fn);
  watcher.register({ record: noop });
  for (const [name, fn] of Object.entries(telescope)) await run(name, fn);
  return out;
}

/** One process emits 100 events per turn, another re-emits them, over a real Redis. */
async function measureRelay(root) {
  const redisChannel = `bench:${process.pid}`;
  const args = ['--receiver', root, '--channel', redisChannel];
  const receiver = fork(fileURLToPath(import.meta.url), args);
  const { createDiagnosticsRedisRelay, emit } = await import(
    pathToFileURL(join(root, 'packages/core/dist/index.js')).href
  );
  const [pub, sub, admin] = connect(root, 3);
  const stop = createDiagnosticsRedisRelay({ pub, sub, redisChannel, libs: ['wire'] });
  await admin.ping();
  await once(receiver, 'message');

  const stats = async () => {
    const text = await admin.info('all');
    return {
      publish: Number(/cmdstat_publish:calls=(\d+)/.exec(text)?.[1] ?? 0),
      bytes: Number(/total_net_input_bytes:(\d+)/.exec(text)?.[1]),
    };
  };
  const [turns, perTurn] = [300, 100];
  // The receiver answers over IPC each time it has seen a whole turn.
  const batch = async () => {
    const done = once(receiver, 'message');
    for (let i = 0; i < perTurn; i++) emit('wire', 'tick', { i, name: 'bench' });
    return (await done)[0];
  };
  let last = await batch();
  for (let i = 0; i < 99; i++) last = await batch();
  const before = await stats();
  const first = last;
  const cpu = process.cpuUsage();
  const at = performance.now();
  for (let i = 0; i < turns; i++) last = await batch();
  const wall = performance.now() - at;
  const used = process.cpuUsage(cpu);
  const after = await stats();
  stop();
  receiver.disconnect();
  for (const client of [pub, sub, admin]) client.disconnect();
  return {
    'PUBLISH commands per turn': (after.publish - before.publish) / turns,
    'bytes sent to Redis per turn': Math.round((after.bytes - before.bytes) / turns),
    'emitting process, CPU microseconds per event': (used.user + used.system) / (turns * perTurn),
    'receiving process, CPU microseconds per event': (last.cpu - first.cpu) / (turns * perTurn),
    'wall time per turn, ms': wall / turns,
    'events delivered': last.seen - first.seen,
  };
}

function connect(root, count) {
  const Redis = createRequire(join(root, 'packages/core/package.json'))('ioredis');
  return Array.from({ length: count }, () => new (Redis.default ?? Redis)(process.env.REDIS_URL));
}

async function receive(root) {
  const { createDiagnosticsRedisRelay, getChannel } = await import(
    pathToFileURL(join(root, 'packages/core/dist/index.js')).href
  );
  const [pub, sub] = connect(root, 2);
  let seen = 0;
  getChannel('wire', 'tick').subscribe(() => {
    if (++seen % 100 !== 0) return;
    const { user, system } = process.cpuUsage();
    process.send({ seen, cpu: user + system });
  });
  createDiagnosticsRedisRelay({ pub, sub, redisChannel: arg('channel'), channels: [] });
  process.on('disconnect', () => process.exit(0));
  await pub.ping();
  setTimeout(() => process.send('ready'), 100);
}

function report({ base, branch }) {
  const cell = (values, digits) => {
    const lo = Math.min(...values).toFixed(digits);
    const hi = Math.max(...values).toFixed(digits);
    const mid = median(values).toFixed(digits);
    return lo === hi ? mid : `${mid} [${lo}-${hi}]`;
  };
  const row = (name, a, b, digits, extra = '') => {
    const delta = ((median(b) / median(a) - 1) * 100).toFixed(0);
    console.log(`| ${name} | ${cell(a, digits)} | ${cell(b, digits)} | ${delta}% |${extra}`);
  };
  console.log(
    '| Case | base, CPU ns/call | branch, CPU ns/call | CPU delta | envelopes per 1000 calls |',
  );
  console.log('| --- | ---: | ---: | ---: | ---: |');
  for (const name of Object.keys(base[0].calls)) {
    const of = (runs) => runs.map((r) => r.calls[name].ns);
    const count = `${base[0].calls[name].envelopes} -> ${branch[0].calls[name].envelopes}`;
    row(name, of(base), of(branch), 0, ` ${count} |`);
  }
  if (!base[0].relay) return;
  console.log('\n| Redis relay, 100 events per turn, two processes | base | branch | delta |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const name of Object.keys(base[0].relay)) {
    const of = (runs) => runs.map((r) => r.relay[name]);
    row(name, of(base), of(branch), name.includes('CPU') || name.includes('ms') ? 2 : 0);
  }
}
