/**
 * Auto-detect variable values from the current environment.
 */

import { diag, classifyError, type AutodetectVar } from './log.js';
import { runTool } from './tool-path.js';

// gh is the only network call on the UI startup path; bound it so a stalled gh
// (hung proxy, expired auth) cannot hang startup.
const DEFAULT_GH_TIMEOUT_MS = 5000;

// PROMPTARGS_GH_TIMEOUT_MS overrides the bound (documented in the README and
// the wrong-values runbook); anything that is not a positive integer falls
// back to the default. There is no upper bound: setting one is the operator's
// deliberate choice to wait longer than the default startup-hang guard.
export function ghTimeoutMs(): number {
  const raw = process.env.PROMPTARGS_GH_TIMEOUT_MS;
  if (raw === undefined || !/^[0-9]+$/.test(raw)) return DEFAULT_GH_TIMEOUT_MS;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_GH_TIMEOUT_MS;
}

// The default 1 MiB maxBuffer makes `git diff` on a large staged change
// throw ENOBUFS, which the catch below turns into a silent "nothing detected"
// (#281). Raise it so large diffs are returned rather than dropped.
const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

// A command that ran and exited non-zero (no repo, no PR, not installed) is
// ordinary "nothing detected" and carries no `code`. A `code` (ETIMEDOUT,
// ENOBUFS) means the lookup itself broke, so the blank may silently take its
// default: say so, without the command output or any path.
function reportFailure(tool: 'git' | 'gh', varName: AutodetectVar, err: unknown): void {
  const code = (err as NodeJS.ErrnoException).code;
  if (typeof code !== 'string') return;
  diag(
    'autodetect_failed',
    { status: tool, error_class: classifyError(err), var: varName },
    `promptargs: auto-detection with ${tool} for {{${varName}}} failed (${code}); a value may be missing or not the one expected`,
  );
}

// git and gh are resolved to absolute paths and run without a shell (see
// tool-path.ts). A tool that is not installed is ordinary "nothing detected".
function git(varName: AutodetectVar, ...args: string[]): string | undefined {
  try {
    const out = runTool('git', args, { maxBuffer: GIT_MAX_BUFFER_BYTES })?.trim();
    // Success with empty output (detached HEAD for `branch --show-current`,
    // clean tree for `diff`) is "nothing detected", not an empty value —
    // otherwise it would override the template default and skip the prompt.
    return out || undefined;
  } catch (err) {
    reportFailure('git', varName, err);
    return undefined;
  }
}

const DIFF_ARGS = ['diff', '--no-color', '--no-ext-diff', '--no-textconv'];

const DETECTORS: Record<string, () => string | undefined> = {
  branch: () => git('branch', 'branch', '--show-current'),
  repo: () => {
    const remote = git('repo', 'remote', 'get-url', 'origin')?.replace(/\/+$/, '');
    if (!remote) return undefined;
    const match = remote.match(/\/([^/]+?)(?:\.git)?$/);
    return match?.[1];
  },
  org: () => {
    const remote = git('org', 'remote', 'get-url', 'origin')?.replace(/\/+$/, '');
    if (!remote) return undefined;
    const match = remote.match(/[/:]([\w.-]+)\/[\w.-]+?(?:\.git)?$/);
    return match?.[1];
  },
  // `color.ui=always`, `diff.external`, and `diff.<driver>.textconv` are
  // honoured even when stdout is a pipe, so force a plain unified diff (#386,
  // #388).
  diff: () => git('diff', ...DIFF_ARGS, '--staged') || git('diff', ...DIFF_ARGS),
  pr: () => {
    try {
      const out = runTool('gh', ['pr', 'view', '--json', 'number', '--jq', '.number'], { timeout: ghTimeoutMs() })?.trim();
      return out || undefined;
    } catch (err) {
      reportFailure('gh', 'pr', err);
      return undefined;
    }
  },
  user: () => git('user', 'config', 'user.name'),
  date: () => new Date().toLocaleDateString('sv-SE'),
};

export const AUTODETECT_VARS = Object.keys(DETECTORS);

// Env var names that look like credentials. The implicit process.env fallback
// must never expand these into prompt output (templates are repo-controlled),
// and the builder UI must never embed them in the served page.
//
// Word-bounded alternatives use (^|_)…(_|$) so PATH, KEYBOARD, PWD (the shell
// cwd) and AUTHOR stay detectable while GITHUB_PAT, SIGNING_KEY, MYSQL_PWD and
// AUTH_HEADER do not.
const SENSITIVE_ENV_PATTERN = new RegExp(
  [
    'TOKEN', 'SECRET', 'PASSWORD', 'PASSWD', 'PASSPHRASE', 'CREDENTIALS?',
    'API_?KEY', 'ACCESS_KEY', 'PRIVATE_KEY', 'BEARER', 'COOKIE', 'WEBHOOK',
    'JWT', 'HMAC', 'OAUTH', 'AUTHORI[SZ]ATION', 'CONN(?:ECTION)?_?STR(?:ING)?',
    '(?:^|_)AUTH(?:_|$)', '(?:^|_)KEYS?(?:_|$)', '_PWD(?:_|$)',
    '(?:^|_)PAT(?:_|$)', '(?:^|_)PASS(?:_|$)', '(?:^|_)DSN(?:_|$)', '(?:^|_)CREDS(?:_|$)',
  ].join('|'),
  'i',
);

export function isSensitiveEnvName(name: string): boolean {
  return SENSITIVE_ENV_PATTERN.test(name);
}

// Values that are credentials regardless of what the variable is called:
// a URL carrying a password in its userinfo (DATABASE_URL, REDIS_URL,
// MONGO_URI, SENTRY_DSN), PEM blocks, JWTs, HTTP Authorization header values
// (Bearer/Basic), and the fixed prefixes vendors stamp on their tokens so
// scanners can recognise them (GitHub, GitLab, OpenAI, Stripe, Slack, AWS,
// Google, npm, Vault, Hugging Face, PyPI, DigitalOcean, Linear, Shopify,
// SendGrid, Databricks, Grafana).
const SENSITIVE_ENV_VALUE_PATTERN = new RegExp(
  [
    '^[a-z][a-z0-9+.-]*://[^/\\s:@]*:[^/\\s@]+@',
    '-----BEGIN ',
    '^eyJ[\\w-]+\\.eyJ[\\w-]+\\.',
    '^(?:Bearer|Basic)\\s+\\S+',
    '^(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}',
    '^glpat-[\\w-]{20,}',
    '^sk-[A-Za-z0-9_-]{20,}',
    '^sk_(?:live|test)_[A-Za-z0-9]{10,}',
    '^xox[abprs]-[\\w-]{10,}',
    '^AKIA[0-9A-Z]{16}$',
    '^AIza[\\w-]{35}$',
    '^npm_[A-Za-z0-9]{36}$',
    '^hvs\\.[\\w-]{20,}',
    '^hf_[A-Za-z0-9]{30,}',
    '^pypi-AgEI[\\w-]{20,}',
    '^dop_v1_[a-f0-9]{60,}',
    '^lin_api_[A-Za-z0-9]{20,}',
    '^shp(?:at|ss|ca|pa)_[a-f0-9]{30,}',
    '^SG\\.[\\w-]{20,}\\.[\\w-]{20,}',
    '^dapi[a-f0-9]{30,}',
    '^glc_[A-Za-z0-9+/=]{30,}',
    '^ya29\\.[\\w-]{20,}',
  ].join('|'),
  'i',
);

export function isSensitiveEnvValue(value: string): boolean {
  return SENSITIVE_ENV_VALUE_PATTERN.test(value);
}

export function autodetect(varName: string): string | undefined {
  // Own-property check: {{constructor}} / {{toString}} must not resolve to
  // Object.prototype members.
  if (Object.hasOwn(DETECTORS, varName)) return DETECTORS[varName]();
  // Fall back to terminal environment variables — but never implicitly expand
  // credential-looking names ({{GITHUB_TOKEN}} in a repo template must not
  // exfiltrate secrets into the generated prompt) or credential-shaped values
  // under innocuous names ({{DATABASE_URL}}). Explicit --flags still work.
  if (isSensitiveEnvName(varName) || !Object.hasOwn(process.env, varName)) return undefined;
  const value = process.env[varName];
  // Treat empty env var as not detected, matching --FOO= flags and git detectors (see #91).
  if (value === undefined || value === '' || isSensitiveEnvValue(value)) return undefined;
  return value;
}

export function autodetectAll(varNames: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of varNames) {
    const value = autodetect(name);
    if (value !== undefined) result[name] = value;
  }
  return result;
}
