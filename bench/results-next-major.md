# Next major: batched Redis relay

Branch `perf/next-major`, on top of `perf/2026-12`. Base below is `perf/2026-12`, so this table shows
only what the breaking change adds. Same setup and script as [results.md](./results.md):

```sh
REDIS_URL=redis://127.0.0.1:6379 node bench/bench-diagnostics.mjs --base <perf/2026-12 checkout> --branch . --only relay
```

| Redis relay, 100 events per turn, two processes | base | branch | delta |
| --- | ---: | ---: | ---: |
| PUBLISH commands per turn | 100 | 1 | -99% |
| bytes sent to Redis per turn | 23090 | 13393 | -42% |
| emitting process, CPU microseconds per event | 10.60 [9.35-12.07] | 4.67 [4.13-5.16] | -56% |
| receiving process, CPU microseconds per event | 3.84 [3.46-4.49] | 2.20 [1.83-2.47] | -43% |
| wall time per turn, ms | 1.75 [1.27-2.50] | 0.96 [0.63-1.33] | -45% |
| events delivered | 30000 | 30000 | 0% |

Five interleaved rounds, median [min-max], real Redis 7. The gain needs several events in one event
loop turn: a turn with a single event is still one PUBLISH, two bytes longer.

## What breaks

- **Wire format.** A turn's events travel as one message, `{ "node", "envs": [...] }`, instead of one
  `{ "node", "env" }` per event. New relays receive both formats. Older relays ignore `envs` and so lose
  those events. Anything else that reads the relay channel must read `envs`.
- **Types.** `RedisLike.pipeline` and the `RedisPipelineLike` export are gone; the relay no longer pipelines.

## Migration

Upgrade processes that receive before processes that publish. When every process does both, use a new
`redisChannel` for the upgraded fleet, or accept that old processes miss new events during the rollout.

## Details

- A batch is split past about 1 MB of envelopes, because Redis disconnects a pub/sub client whose output
  buffer passes 32 MB by default.
- An unserializable event is dropped alone. A failed publish now loses its batch, where it used to lose one
  event, but relays are best effort and a connection that is down loses the whole turn either way.
- A rejected `publish` promise is swallowed. On 1.x a single-event turn leaves it unhandled.
