# @dudousxd/nestjs-diagnostics

## 1.0.2

### Patch Changes

- [#134](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/134) [`f54c2ae`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/f54c2aecd5a29938132a28063b163863fc8fc869) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Track `@nestjs/authentication` 1.1, which adds the `password-reset-refused` channel: `subscribeOfficial("authentication", "all", …)` now receives it. The `@nestjs/workflows` and `@nestjs/mail` lists are verified against 1.0.1.

## 1.0.1

### Patch Changes

- [#117](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/117) [`03b43c7`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/03b43c7651efc43ea09d697673f4f44ffebb3b4d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Events nobody handles cost nothing again. An `@OnDiagnostic` listener with a RegExp now subscribes only to the channels it matches, instead of every channel of its lib, and the Telescope watcher no longer subscribes to events listed in `exclude`, so `emit()` skips the envelope for both. The Redis relay drops its own echoes without parsing them, and `trace()` does no work for phases nobody listens to.

- [#117](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/117) [`03b43c7`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/03b43c7651efc43ea09d697673f4f44ffebb3b4d) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - The Redis relay no longer leaves an unhandled promise rejection, which ends the process by default, when Redis rejects a publish, subscribe or unsubscribe because the connection is down. A failed subscribe is reported as a process warning.

## 1.0.0

### Major Changes

- [#104](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/104) [`b85901e`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/b85901ec9d47faee94b0f2825a10851c2710e5f9) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Refresh dependencies to their latest versions and promote every package still at 0.x to 1.0.0.

## 0.13.0

### Minor Changes

- [#93](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/93) [`bfb109d`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/bfb109dda1f0145ab8e15d9b71d1182f46637978) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Track the `@nestjs/authentication` and `@nestjs/authorization` 1.0.0 releases: `NESTJS_AUTHENTICATION_CHANNELS` (and `subscribeOfficial('authentication', ...)`) now include the two new event types `passkey-refused` and `handoff-refused`, and `OFFICIAL_PACKAGE_VERSIONS` records `1.0.0` for both packages. The `nestjs:authorization:denied` channel is unchanged.

## 0.12.0

### Minor Changes

- [#91](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/91) [`de0fc28`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/de0fc284af25b9923906086e51926dee768baca2) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - App attribution on the event envelope: `emit(lib, event, payload, { app })` stamps `app` (the tenant app the event is about) on the `DiagnosticEvent`. It must match `[A-Za-z0-9_.-]{1,64}`; an invalid value is dropped (the event is still published) with a warning outside production (`AVIARY_DIAGNOSTICS_INVALID_APP`, once per value), and `emit` never throws. The Redis relay carries `app` unchanged and the recent-events buffer keeps it. The Telescope watcher tags such an entry `app:<name>` and records `app` in its content. Events without `app` are unchanged. Rule: the process that coordinates an action emits its event; when a control plane coordinates it for a tenant, only the control plane emits, with `app` set to the tenant.

## 0.11.0

### Minor Changes

- [#87](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/87) [`bc3f049`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/bc3f049c7fdc8b4fada0c6593fc8f399e4bd6bba) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add MCP dev tools: `DiagnosticsModule` registers `diagnostics_list_channels`, `diagnostics_list_listeners` and `diagnostics_list_recent_events` in the Aviary dev-tools slot (`Symbol.for('@dudousxd/aviary:dev-tools')`, created when absent). They register without an `authorize`, so the agent dev endpoint's `devTools.authorize` gates them (open outside production, denied in production without it); a hub that cannot gate console-less libs leaves them out. `devTools: false` turns them off. `transportKind(provider)` tells which built-in factory made a transport.

- [#87](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/87) [`bc3f049`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/bc3f049c7fdc8b4fada0c6593fc8f399e4bd6bba) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add a recent-events buffer: a fixed-size in-process ring of the last diagnostics events (`aviary:*` events, `trace()` span phases and first-party `nestjs:*` events), with secret-looking keys redacted and payloads cut to 2 KB. `DiagnosticsModule` starts it unless `NODE_ENV` is `'production'`; `recent: true | { size } | false` overrides the default. Read it with the `DiagnosticsRecentEvents` provider or `recentEvents(filter)`.

## 0.10.0

### Minor Changes

- [#83](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/83) [`8165587`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/8165587650f3809b417b2b9294d6a8a5ab490a2a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - **Breaking:** require Node.js 24 or newer (`engines.node` is now `>=24`, was `>=20`). CI tests on Node 24 and 26. No API changes: see the Upgrading page in the docs.

## 0.9.0

### Minor Changes

- [#81](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/81) [`ebdacd0`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/ebdacd09676892eca5bf2d359b6edd8079600015) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Listeners with delivery transports and `role`.

  - Every envelope from `emit` and `trace` carries a unique `id` (a UUID). Relays keep it, so the same event has the same `id` in every process.
  - `@OnDiagnostic(lib, event?)` accepts a `RegExp` for `event`, and checks the handler's parameter against the `ChannelRegistry` payload for registered channels. Each listener has a stable id, `<ClassName>#<method>`; two listener classes with the same name fail the bootstrap.
  - `DiagnosticsModule.forRoot({ default, transports, role, nodeId })` and `forRootAsync(...)` select how listeners run across processes, with the `transports` factory:
    - `transports.redis({ pub, sub })`: broadcast over Redis pub/sub, best-effort.
    - `transports.queue({ connection })`: one BullMQ job per `(listener, event)`, retried when the handler throws (optional peer `bullmq`).
    - `transports.durable(options)`: one durable run per `(listener, event)` through `@dudousxd/nestjs-durable-diagnostics/delivery`, imported only when selected; bootstrap fails with a clear message when it is missing or durable is not configured.
      With `queue` and `durable`, delivery happens once, from the emitting process.
  - `role: 'all' | 'api' | 'worker'`: `'api'` emits and hands work to the transport but never consumes or runs listeners. `'api'`/`'worker'` without a `default` transport fail the bootstrap.
  - The Redis relay now lives in `@dudousxd/nestjs-diagnostics` (`createDiagnosticsRedisRelay`); `@dudousxd/nestjs-diagnostics-redis` re-exports it. It takes `receive: false` for a publish-only relay (then `sub` is optional), and marks re-emitted copies (`isRelayed`).

## 0.8.1

### Patch Changes

- [#77](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/77) [`5730846`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/5730846a07b685effba58b344004722dc4d7f08c) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Docs: `OfficialDiagnosticEvent` TSDoc no longer says Telescope's `DiagnosticWatcher` records `nestjs:*`; READMEs note the removed-channel test and the Telescope peer range.

## 0.8.0

### Minor Changes

- [#71](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/71) [`f4c910b`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/f4c910b0651ee9419aa452268f23646533d10306) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Add `subscribeOfficial(lib, types | 'all', fn)`, which subscribes to the first-party `nestjs:<lib>:<type>` channels (`@nestjs/resilience`, `workflows`, `authentication`, `authorization`, `mail`) and wraps each raw payload in the Aviary envelope, with `traceId` from the context accessor and `source: 'nestjs'`. The channel lists are exported per lib (`NESTJS_*_CHANNELS`, `OFFICIAL_CHANNELS`), pinned to `OFFICIAL_PACKAGE_VERSIONS`, and guarded by a drift test. Aviary never publishes on `nestjs:*`.

## 0.7.2

### Patch Changes

- [`db48c6e`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/db48c6e5484bbccbb8ed34a633816ad1ed252c47) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Document the capability token trio in English, and correct two claims

  Comment-only change to `capability.ts`, `inject-capability.ts` and
  `conformance.ts`, the only three source files whose doc comments were written in
  Portuguese. Two statements were also wrong and are fixed: `capability()` is not
  the single source of the `@dudousxd/nestjs-<lib>:<name>` naming (`CONTEXT_ACCESSOR`
  spells the same token by hand, as `capability.spec.ts` pins), and
  `assertCapabilityNaming` checks the token's name, not that `capability()` minted
  it. `InjectCapability`'s dangling pointer to an out-of-repo plan is replaced with
  the in-repo `CapabilityOf` type and the reason it is exported from the `/nestjs`
  subpath only. No runtime behavior changes.

## 0.7.1

### Patch Changes

- [`96d300d`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/96d300d3af86b77fbdf16b307d986aec922945c4) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - add NestJS 12 to the supported peer range

## 0.7.0

### Minor Changes

- [`1568de4`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/1568de44f05770ad2559f7d6d4ea38d9d213d7e5) - Cross-lib dedup, no consumer config: lib-specific telescope watchers (nestjs-agent's,
  nestjs-media's) record their `aviary:<lib>:<event>` channels as first-class typed entries — and
  the generic bridge recorded them AGAIN as `diagnostic` entries unless the consumer hand-maintained
  an exclude list. Now the libs resolve it themselves:

  - core: `claimDiagnostics(lib, events)` registers `lib:event` keys in a process-global,
    refcounted claim registry (`Symbol.for('aviary:diagnostics:claims')` — the raw convention is
    documented so packages without this dependency can participate); returns a release fn.
    `isDiagnosticClaimed(lib, event)` reads it.
  - telescope: the generic watcher checks claims AT RECORD TIME (order-independent) and skips
    claimed keys by default. `recordClaimed: true` opts back in; `exclude` still exists — its job
    is muting noisy events (e.g. `media:upload.progress`), not dedup.

  Lib watchers claim in their own upcoming releases; until then behavior is unchanged (nothing
  claims → everything records, exactly as today).

## 0.6.1

### Patch Changes

- [#14](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/14) [`cced7fc`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/cced7fc843c84eaf7b51686321294355bf2dd346) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Ship TanStack Intent agent skills (SKILL.md) inside the package.

## 0.6.0

### Minor Changes

- [`16bd3a5`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/16bd3a5ae975edb8e8b9b8ea59d52e7a9a0b470f) - Diagnostics events can carry an optional `durationMs`. `emit(lib, event, payload, { durationMs })` stamps a wall-clock duration onto the envelope, and the generic Telescope watcher forwards it to the recorded entry's `durationMs`. This lets an observer (e.g. the Telescope OTel exporter) turn an `aviary:<lib>:<event>` stream into a **duration histogram** (p95/p99) instead of only a counter — so latency metrics can move onto the diagnostics→telescope path without losing their distribution.

## 0.5.0

### Minor Changes

- [`ade4cad`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/ade4cad4ce96dc1e8a83d136f7f15477cf3183fb) - Add the "capabilities" half of the integration protocol, alongside the existing event transport:

  - `capability(lib, name)` — single canonical source for cross-lib DI token names (`@dudousxd/nestjs-<lib>:<name>` via `Symbol.for`), the mirror of `channelName`.
  - `CapabilityRegistry` (augmentable via declaration merging) + `CapabilityOf<TLib, TName>` — the typed registry mirroring `ChannelRegistry`/`PayloadOf`.
  - `InjectCapability(lib, name)` — optional, typed parameter injector equivalent to `@Optional() @Inject(capability(lib, name))`, removing hand-copied magic-string tokens between libraries.
  - `assertCapabilityNaming(lib, tokens)` — contract-test helper that turns token-naming drift into a failing test.

## 0.4.0

### Minor Changes

- [`5d035d1`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/5d035d11263b40b2af1aaa18c1ffc6f03ec66df3) - Add the `@dudousxd/nestjs-diagnostics/nestjs` subpath: `@OnDiagnostic(lib, event?)`,
  `DiagnosticsModule.forRoot()`, and a `DiscoveryService` explorer that subscribes
  diagnostics channels to provider methods for ergonomic, DI-friendly in-app
  reactions. `@nestjs/*` are optional peers; the main barrel stays
  framework-agnostic.

## 0.3.0

### Minor Changes

- [#7](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/7) [`a78672e`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/a78672ef871610df13fb3cb875d15bc993c564ad) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - feat: ecosystem improvements across the diagnostics core and Telescope watcher.

  - **Envelope schema version (`v`):** every emitted envelope now carries an explicit schema-version field (`v`) so recorders and watchers can evolve the payload shape over time and detect/route by version. The Telescope watcher reads `v` when recording entries.
  - **Per-emit sampling hook:** emit accepts an optional per-emit sampling decision, letting callers cheaply drop a fraction of events at the emit site (before payload work is done) without disabling a channel wholesale.
  - **`tracingChannel()` + `trace()` helper:** a span-like wrapper over `node:diagnostics_channel`'s tracing-channel semantics that pairs `start`/`end`/`asyncStart`/`asyncEnd`/`error` events for a single logical operation, so a synchronous block or a promise can be traced with correct begin/finish/error correlation. The `trace()` helper wraps a function (sync or async) and publishes the matched lifecycle events automatically, including the `error` channel on throw/reject.
  - **Typed channel registry:** the channel registry is now generic over a compile-time payload-type map, so `channel(name)` and the corresponding publish/subscribe surfaces are typed to the registered payload for that channel name — catching mismatched payloads at compile time while staying erased at runtime.
  - **Packaging hygiene:** the core package declares a conservative `sideEffects` allowlist (rather than `false`) that preserves the module-level `globalThis` / `Symbol.for` registry and context-accessor registration so a bundler can never tree-shake the cross-copy-stable global state away; pure modules remain tree-shakeable.

  Also includes a `LICENSE` file at the repo root.

### Patch Changes

- [#7](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/7) [`a78672e`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/a78672ef871610df13fb3cb875d15bc993c564ad) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - chore: packaging hygiene — declare `sideEffects` for safe tree-shaking.

  The core package now declares `sideEffects` as an explicit allowlist of the modules that register process-global state at import time (the cross-copy-stable channel registry and context accessor on `globalThis` via `Symbol.for`, plus the reset hooks): `registry`, `context-accessor`, `channel`, and `trace`. It is deliberately **not** `false`, so a bundler can never tree-shake those global registrations away and break cross-copy registry stability; pure modules stay tree-shakeable.

  The telescope package declares `sideEffects: false` — it has no module-level side effects (the watcher subscribes to channels only at runtime, inside `register()`), so consumers get full tree-shaking.

  No runtime behavior changes; the `exports`/`types` maps already resolve correctly under NodeNext.

## 0.2.3

### Patch Changes

- [`a37a2cd`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/a37a2cd8320188fc158ff34645eddbedad1968cd) - perf: keep the emit envelope monomorphic on the hot path — build it with a stable key set (traceId always present) instead of a conditional spread, avoiding a throwaway intermediate object per emit (~30% faster envelope build).

## 0.2.2

### Patch Changes

- [#4](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/4) [`2d9b817`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/2d9b817158b058e0c6413acfa8c2b3acd3728a6a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Make `emit()`/`getChannel()` ~11x cheaper on the hot path by memoizing the
  resolved channel per `(lib, event)` pair. Previously every call re-built the
  `aviary:<lib>:<event>` string, re-looked-up the node channel, and re-checked the
  registry — ~174 ns/op even when nobody was subscribed. Now the first call for a
  pair pays that cost and every subsequent call is two `Map.get`s returning the same
  channel object (~16 ns/op; the no-subscriber path allocates nothing). The
  consumer-side pattern of caching the channel and gating on `hasSubscribers` before
  calling `emit` (~4 ns/op) stays the cheapest and remains recommended.

  No API or behavior change: channel identity, registry discovery
  (`registeredChannels`/`onChannelRegistered`), `hasSubscribers` gating,
  `opts.traceId` precedence, and never-throw are all unchanged.

## 0.2.1

### Patch Changes

- [#2](https://github.com/DavideCarvalho/nestjs-diagnostics/pull/2) [`620c4bc`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/620c4bc08ce61f7059a2dd6ce2cdc19f2d5388a5) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Harden the cross-copy state to process-global singletons (keyed by `Symbol.for`
  on `globalThis`):

  - the channel **registry** (`registeredChannels` / `onChannelRegistered`), so the
    generic Telescope watcher discovers every emitted channel; and
  - the **context accessor** (`setContextAccessor` / `resolveTraceId`), so a `traceId`
    registered through one copy is visible to `emit()` in another.

  This matters when more than one physical copy of the package is loaded — divergent
  version ranges that pnpm cannot dedupe into a single instance. The
  `node:diagnostics_channel` objects were already process-global; this makes their
  discovery registry and the trace accessor equally global. No API change.

## 0.2.0

### Minor Changes

- [`fce932d`](https://github.com/DavideCarvalho/nestjs-diagnostics/commit/fce932df74ba25d47d9b41b3dc03b61674bd976f) - Initial release.

  `@dudousxd/nestjs-diagnostics` — a standard convention for `@dudousxd/nestjs-*`
  libraries to emit observability events over `node:diagnostics_channel`. Channels
  are named `aviary:<lib>:<event>`; `emit(lib, event, payload, opts?)` builds a
  `DiagnosticEvent` envelope (`ts`, `lib`, `event`, optional `traceId`, `payload`)
  and publishes only when the channel has subscribers. A process-wide registry
  (`registeredChannels()` + `onChannelRegistered()`) makes every channel
  discoverable, since `diagnostics_channel` has no wildcard subscription. An
  optional context accessor (`setContextAccessor`) auto-fills `traceId`.

  `@dudousxd/nestjs-diagnostics-telescope` — a `nestjs-telescope` extension whose
  single generic `DiagnosticWatcher` subscribes to every registered channel
  (current + future) and records each event as a `diagnostic` entry, with a
  "Diagnostics" dashboard page.
