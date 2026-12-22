---
'@dudousxd/nestjs-diagnostics': patch
'@dudousxd/nestjs-diagnostics-telescope': patch
---

Events nobody handles cost nothing again. An `@OnDiagnostic` listener with a RegExp now subscribes only to the channels it matches, instead of every channel of its lib, and the Telescope watcher no longer subscribes to events listed in `exclude`, so `emit()` skips the envelope for both. The Redis relay drops its own echoes without parsing them, and `trace()` does no work for phases nobody listens to.
