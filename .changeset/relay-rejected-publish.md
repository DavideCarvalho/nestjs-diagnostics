---
'@dudousxd/nestjs-diagnostics': patch
---

The Redis relay no longer leaves an unhandled promise rejection, which ends the process by default, when Redis rejects a publish, subscribe or unsubscribe because the connection is down. A failed subscribe is reported as a process warning.
