# Benchmark results: diagnostics hot paths (2026-12)

Current major (1.x), no breaking change. Base is `0311650` (`main`), branch is `perf/2026-12`.

```sh
pnpm install --frozen-lockfile && pnpm build   # in both checkouts
docker run -d --rm --name bench-redis -p 127.0.0.1:6379:6379 redis:7-alpine
REDIS_URL=redis://127.0.0.1:6379 node bench/bench-diagnostics.mjs --base <base checkout> --branch .
```

Node 24.22.2, Redis 7, Linux, a shared 8-core machine. Five rounds, each a fresh process per side in
alternating order. Times are **CPU nanoseconds per call** (`process.cpuUsage`), median [min-max]. An
envelope is the event object `emit`/`trace` builds when a channel has a subscriber. Base measured
against itself moved by up to 14%, so a smaller delta means "no change".

| Case | base, CPU ns/call | branch, CPU ns/call | CPU delta | envelopes per 1000 calls |
| --- | ---: | ---: | ---: | ---: |
| emit, no subscriber | 8 [8-208] | 8 [8-11] | 3% | 0 -> 0 |
| emit, one subscriber | 192 [182-542] | 177 [150-215] | -8% | 1000 -> 1000 |
| emit with durationMs and app | 223 [208-323] | 201 [174-278] | -10% | 1000 -> 1000 |
| emit, exact @OnDiagnostic listener | 390 [335-535] | 350 [267-486] | -10% | 1000 -> 1000 |
| emit, lib with a RegExp listener, no match | 304 [276-450] | 11 [10-13] | -97% | 1000 -> 0 |
| emit, lib with a RegExp listener, match | 468 [439-612] | 295 [288-372] | -37% | 1000 -> 1000 |
| trace, no subscriber | 14 [13-16] | 13 [13-15] | -6% | 0 -> 0 |
| trace sync, only `start` subscribed | 524 [478-541] | 437 [408-575] | -17% | 1000 -> 1000 |
| trace sync, end/asyncEnd/error subscribed | 526 [498-549] | 518 [480-529] | -1% | 1000 -> 1000 |
| trace async, end/asyncEnd/error subscribed | 927 [784-2700] | 1032 [933-1094] | 11% | 2000 -> 2000 |
| recent events: record one | 950 [871-1163] | 887 [804-1023] | -7% | 0 -> 0 |
| relay: receive own echo | 711 [698-757] | 14 [13-15] | -98% | 0 -> 0 |
| emit, recorded by Telescope watcher | 298 [283-326] | 298 [289-323] | -0% | 1000 -> 1000 |
| emit, muted by Telescope `exclude` | 322 [301-363] | 13 [11-17] | -96% | 1000 -> 0 |

| Redis relay, 100 events per turn, two processes | base | branch | delta |
| --- | ---: | ---: | ---: |
| PUBLISH commands per turn | 100 | 100 | 0% |
| bytes sent to Redis per turn | 23090 | 23090 [23090-23091] | 0% |
| emitting process, CPU microseconds per event | 12.37 [11.77-13.65] | 11.19 [10.05-12.54] | -10% |
| receiving process, CPU microseconds per event | 4.43 [4.39-4.74] | 4.50 [4.14-4.64] | 2% |
| wall time per turn, ms | 3.95 [2.82-4.88] | 3.88 [3.47-4.34] | -2% |
| events delivered | 30000 | 30000 | 0% |

## What changed

- **RegExp listeners.** `@OnDiagnostic(lib, /pattern/)` subscribed to every channel of the lib, so each
  `emit` there built an envelope that dispatch then threw away. It now subscribes to matching channels only.
- **Telescope `exclude`.** Muted events were still subscribed, built and then dropped. They are no longer
  subscribed. This matters most for the busy channels people mute. While the recent-events buffer runs
  (the default outside production) it still hears them, so the saving is for production.
- **Relay echo.** Redis returns every message to its publisher. The relay recognizes its own by prefix
  instead of parsing the envelope.
- **`trace()`** gates each phase before reading the clock or building its fields.
- The listener cache is keyed by lib, then event, instead of by a string built per event.

## What did not improve

- `emit` and `trace` with no subscriber were already free (8 and 14 ns).
- `emit` with a subscriber, and `trace` with Telescope's phases subscribed: within noise. The cost is the
  UUID, the envelope and the publish itself. The 11% on async `trace` above is noise: repeated alone with
  21 rounds of 150 ms (`--only 'trace ' --rounds 21 --ms 150`) it was 833 -> 838 ns, sync 497 -> 501, and
  `start` only 467 -> 417 (-11%).
- Recent-events recording: within noise.
- Redis traffic: unchanged at one PUBLISH per event (already one pipeline per turn since #64). Fewer
  commands need a new wire format, which is on `perf/next-major`.
