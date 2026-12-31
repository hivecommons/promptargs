/**
 * Opt-in structured diagnostics. With PROMPTARGS_LOG=json, diagnostics are
 * written to stderr as one JSON object per line with a fixed, bounded field
 * set. Template contents, argument values, paths and URLs are never logged.
 */

export type LogEvent =
  | 'ui_host_rejected'
  | 'ui_host_rejected_total'
  | 'ui_token_rejected'
  | 'ui_token_rejected_total'
  | 'ui_asset_error'
  | 'ui_request'
  | 'ui_start_error'
  | 'ui_browser_open_failed'
  | 'cli_iteration'
  | 'cli_error'
  | 'cli_subcommand_collision'
  | 'loader_dir_unreadable'
  | 'loader_entries_skipped'
  | 'loader_dir_symlink'
  | 'resolver_glob_dir_unreadable'
  | 'autodetect_failed'
  | 'tool_unstartable';

export type ErrorClass = 'usage' | 'not_found' | 'io' | 'port_in_use' | 'unknown';

export type AutodetectVar = 'branch' | 'repo' | 'org' | 'diff' | 'pr' | 'user';

export interface LogFields {
  status?: number | string;
  duration_ms?: number;
  error_class?: ErrorClass;
  count?: number;
  current?: number;
  total?: number;
  var?: AutodetectVar;
}

export function jsonLogEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PROMPTARGS_LOG === 'json';
}

// Warns once when PROMPTARGS_LOG is set to a non-empty value other than the
// exact string "json", which would otherwise be ignored silently. The value is
// JSON-quoted so control characters cannot reach the terminal.
export function warnUnsupportedLogValue(env: NodeJS.ProcessEnv = process.env): void {
  const value = env.PROMPTARGS_LOG;
  if (value === undefined || value === '' || value === 'json') return;
  console.error(`promptargs: PROMPTARGS_LOG=${JSON.stringify(value)} ignored; the only supported value is "json"`);
}

export function classifyError(err: unknown): ErrorClass {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') return 'not_found';
  if (code === 'EADDRINUSE') return 'port_in_use';
  if (typeof code === 'string' && code.startsWith('E')) return 'io';
  if ((err as Error | undefined)?.name === 'UsageError') return 'usage';
  return 'unknown';
}

// Writes a JSON line when enabled; otherwise prints the legacy text fallback
// (when given) so default output stays byte-for-byte unchanged.
export function diag(event: LogEvent, fields: LogFields, legacy?: string): void {
  if (!jsonLogEnabled()) {
    if (legacy !== undefined) console.error(legacy);
    return;
  }
  const line: Record<string, unknown> = { event };
  for (const key of ['status', 'duration_ms', 'error_class', 'count', 'current', 'total', 'var'] as const) {
    if (fields[key] !== undefined) line[key] = fields[key];
  }
  console.error(JSON.stringify(line));
}

// Request logging has no legacy output, so it is silent unless enabled.
export function logRequest(status: number, startedAt: bigint): void {
  const duration_ms = Number((process.hrtime.bigint() - startedAt) / 1000n) / 1000;
  diag('ui_request', { status, duration_ms });
}
