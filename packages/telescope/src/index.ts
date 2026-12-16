export {
  buildDiagnosticEntry,
  buildDiagnosticSpanEntry,
  DIAGNOSTIC_ENTRY_TYPE,
  type DiagnosticEntryContent,
  type DiagnosticEntryContentBase,
  type DiagnosticSpanEntryContent,
  DiagnosticWatcher,
  type DiagnosticWatcherOptions,
  isDiagnosticEvent,
  isSpanEvent,
} from './diagnostic.watcher.js';
export {
  type DiagnosticsTelescopeOptions,
  default,
  nestjsDiagnosticsTelescope,
} from './diagnostics-telescope.extension.js';
