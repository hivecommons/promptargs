import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autodetect, isSensitiveEnvName, isSensitiveEnvValue, AUTODETECT_VARS } from './autodetect.js';
import { truncateValue, PREVIEW_MAX_CHARS } from './truncate.js';
import { diag, classifyError, jsonLogEnabled, logRequest } from './log.js';
import { childEnv, windowsCommandInterpreter } from './tool-path.js';

const DEFAULT_PORT = 3700;
const OPEN_DELAY_MS = 500;
const ENV_VAL_PREVIEW_MAX_CHARS = 80;

const SKIP_ENV_PREFIXES = [
  'npm_', 'LESS', 'LS_COLORS', 'LSCOLORS', 'TERM_', 'XPC_', 'SECURITYSESSION',
  'COMMAND_MODE', 'LaunchInstanceID', 'ITERM', '__CF', '__NEXT', 'VSCODE',
  'ELECTRON', 'CHROME', 'COLORTERM', 'SHLVL', 'LOGNAME', 'OLDPWD', '_',
];

const SKIP_ENV_EXACT = new Set([
  'HOME', 'PWD', 'SHELL', 'TERM', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'PAGER', 'MANPATH', 'INFOPATH', 'DISPLAY', 'SSH_AUTH_SOCK', 'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID', 'Apple_PubSub_Socket_Render',
  'MallocNanoZone', 'ORIGINAL_XDG_CURRENT_DESKTOP', 'GIT_ASKPASS',
]);

export function shouldSkipEnv(key: string): boolean {
  if (SKIP_ENV_EXACT.has(key)) return true;
  return SKIP_ENV_PREFIXES.some(p => key.startsWith(p));
}

export { truncateValue };

export interface EnvData {
  git: Record<string, string>;
  terminal: Record<string, string>;
}

export function collectEnvVars(): EnvData {
  const git: Record<string, string> = {};
  for (const name of AUTODETECT_VARS) {
    const value = autodetect(name);
    if (value !== undefined) {
      git[name] = name === 'diff'
        ? truncateValue(value, PREVIEW_MAX_CHARS)
        : value;
    }
  }

  const terminal: Record<string, string> = {};
  for (const [key, val] of Object.entries(process.env)) {
    // Never embed credential-looking names or credential-shaped values in the
    // served page.
    if (!val || shouldSkipEnv(key) || isSensitiveEnvName(key) || isSensitiveEnvValue(val)) continue;
    terminal[key] = truncateValue(val, ENV_VAL_PREVIEW_MAX_CHARS);
  }

  return { git, terminal };
}

export interface StartUIOptions {
  openBrowser?: boolean;
  /** Called once the browser-open attempt has settled (opener exited or failed to run). */
  onBrowserOpenSettled?: () => void;
  /**
   * Milliseconds to wait between the server listening and attempting the
   * browser open, so the terminal has printed the URL first. Defaults to
   * OPEN_DELAY_MS (500); tests pass 0 so spawned children settle on the
   * opener exec instead of the delay (#588).
   */
  openDelayMs?: number;
}

export function buildUIHtml(rawHtml: string, envVars: EnvData): string {
  // Escape "<" so env values cannot break out of the script tag (e.g. "</script>").
  const envJson = JSON.stringify(envVars).replace(/</g, '\\u003c');
  const envScript = `<script>window.__PROMPTARGS_ENV__ = ${envJson};</script>`;
  // Function replacer: a replacement *string* would expand `$&`, "$`" and "$'"
  // found in env values into surrounding raw HTML, undoing the escaping above.
  return rawHtml.replace(/<script\b/, (match) => `${envScript}\n${match}`);
}

// Browser-facing modules the builder UI imports directly instead of
// hand-reimplementing their logic (see buildUIHtml / ui.html). Serving the
// exact compiled files means the browser runs the same code the CLI does.
const STATIC_JS_ROUTES: Record<string, string> = {
  '/parser.js': 'parser.js',
  '/flags.js': 'flags.js',
  '/iterate.js': 'iterate.js',
  '/mustache.mjs': 'mustache.mjs',
};

// Query parameter carrying the per-run access token (see startUI).
export const UI_TOKEN_PARAM = 't';
const UI_TOKEN_BYTES = 16;

// The page embeds environment data and is reached through a tokened URL, so
// the browser must not keep a copy on disk after the server exits, and must
// not send that URL as the Referer when the page's outbound links are followed.
export const PAGE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
});

const INLINE_SCRIPT_PATTERN = /<script\b[^>]*>([\s\S]*?)<\/script>/g;

// The page only ever runs its own inline blocks and the module routes above,
// and never talks to the network, so the policy pins exactly those: inline
// scripts by hash (the env block differs per run, so hashes are computed
// from the served HTML rather than written into ui.html), modules from
// 'self', and no connect/img/font/frame sources that could carry the
// embedded environment off the machine. Inline <style> and style="" stay
// allowed: with every network source closed, CSS has nowhere to send data.
export function buildContentSecurityPolicy(html: string): string {
  const hashes: string[] = [];
  for (const match of html.matchAll(INLINE_SCRIPT_PATTERN)) {
    if (match[1].trim() === '') continue;
    // HTML parsing normalizes CRLF and lone CR to LF before CSP hashes the
    // script text. Match that normalization even in Windows source checkouts.
    const source = match[1].replace(/\r\n?/g, '\n');
    hashes.push(`'sha256-${createHash('sha256').update(source, 'utf8').digest('base64')}'`);
  }
  return [
    "default-src 'none'",
    `script-src 'self'${hashes.length ? ' ' + hashes.join(' ') : ''}`,
    "style-src 'unsafe-inline'",
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function buildPageHeaders(html: string): Record<string, string> {
  return { ...PAGE_HEADERS, 'Content-Security-Policy': buildContentSecurityPolicy(html) };
}

export function requestCarriesToken(url: string | undefined, token: string): boolean {
  if (!url) return false;
  let supplied: string | null;
  try {
    supplied = new URL(url, 'http://localhost').searchParams.get(UI_TOKEN_PARAM);
  } catch {
    return false;
  }
  if (supplied === null) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(token, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function portInUseHint(port: number): string {
  return `--port=${port + 1 > 65535 ? 0 : port + 1}`;
}

export function allowedHostsFor(boundPort: number): Set<string> {
  const hosts = new Set<string>();
  hosts.add(`localhost:${boundPort}`);
  hosts.add(`127.0.0.1:${boundPort}`);
  hosts.add(`[::1]:${boundPort}`);
  // Clients omit the port from Host when it is the scheme default (RFC 9110 §7.2).
  if (boundPort === 80) {
    hosts.add('localhost');
    hosts.add('127.0.0.1');
    hosts.add('[::1]');
  }
  return hosts;
}

export function startUI(port = DEFAULT_PORT, options: StartUIOptions = {}): Server {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const htmlPath = join(__dirname, 'ui.html');
  let rawHtml: string;

  try {
    rawHtml = readFileSync(htmlPath, 'utf-8');
  } catch {
    diag('ui_start_error', { error_class: 'not_found' }, 'UI file not found. Reinstall @hivecommons/promptargs.');
    process.exit(1);
  }

  const html = buildUIHtml(rawHtml, collectEnvVars());
  const pageHeaders = buildPageHeaders(html);

  // Filled once the server is bound, because port 0 means the OS picks one.
  const ALLOWED_HOSTS = new Set<string>();

  // Loopback is shared by every account on the machine, so the Host check
  // alone still lets another local user read the embedded environment. The
  // page is only served to a client presenting this per-run random token,
  // which reaches the user's browser solely through the printed/opened URL.
  const token = randomBytes(UI_TOKEN_BYTES).toString('hex');

  let rejectedHosts = 0;
  let rejectedTokens = 0;

  const server = createServer((req, res) => {
    // ui_request is emitted only for requests that pass both the Host and
    // token checks. Rejected requests are already counted by the one-shot
    // ui_host_rejected / ui_token_rejected events plus the shutdown totals,
    // and the public static modules need no token, so a per-request line for
    // any of those would let another local process drive unbounded log
    // volume against the shared loopback port.
    let served = false;
    if (jsonLogEnabled()) {
      const startedAt = process.hrtime.bigint();
      res.on('finish', () => {
        if (served) logRequest(res.statusCode, startedAt);
      });
    }

    // Reject non-local Host headers to block DNS-rebinding reads of env data.
    if (!req.headers.host || !ALLOWED_HOSTS.has(req.headers.host)) {
      // Never log the Host header or URL: both are attacker-controlled.
      if (rejectedHosts++ === 0) {
        diag('ui_host_rejected', { status: 403 }, 'promptargs: rejected request with unexpected Host header (further rejections suppressed)');
      }
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const file = req.url ? STATIC_JS_ROUTES[req.url] : undefined;
    if (file) {
      try {
        const js = readFileSync(join(__dirname, file), 'utf-8');
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(js);
      } catch (err) {
        diag('ui_asset_error', { status: 404, error_class: classifyError(err) },
          `promptargs: failed to load static asset ${req.url} (${(err as NodeJS.ErrnoException).code ?? 'unknown'})`);
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
      return;
    }

    // Only the page embeds environment data; the module routes above are
    // public package code and stay reachable for the page's relative imports.
    if (!requestCarriesToken(req.url, token)) {
      if (rejectedTokens++ === 0) {
        diag('ui_token_rejected', { status: 403 }, 'promptargs: rejected request without the access token printed at startup (further rejections suppressed)');
      }
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    served = true;
    res.writeHead(200, pageHeaders);
    res.end(html);
  });

  // Set once the server is bound, so a listen failure can be told apart from
  // a later runtime error on a running server.
  let listening = false;

  // Bind loopback only: the page embeds environment variables and must never
  // be reachable from other machines on the network.
  server.listen(port, '127.0.0.1', () => {
    listening = true;
    const boundPort = (server.address() as AddressInfo).port;
    for (const h of allowedHostsFor(boundPort)) ALLOWED_HOSTS.add(h);
    const url = `http://localhost:${boundPort}/?${UI_TOKEN_PARAM}=${token}`;
    console.log(`promptargs builder running at ${url}`);
    console.log('Press Ctrl+C to stop.\n');

    if (options.openBrowser ?? true) {
      setTimeout(() => {
        import('node:child_process').then(({ exec }) => {
          const cmd = process.platform === 'darwin' ? 'open' :
                      process.platform === 'win32' ? 'start' : 'xdg-open';
          // The URL is program-generated (digits and hex only) but carries a
          // "?", so quote it for the shell; `start` reads its first quoted
          // argument as a window title, hence the empty one on Windows.
          const command = cmd === 'start' ? `start "" "${url}"` : `${cmd} "${url}"`;
          // On Windows, name the command interpreter by absolute path and
          // keep its bare-name lookups on PATH; elsewhere the defaults apply.
          const windows = process.platform === 'win32';
          const execOptions = windows ? { shell: windowsCommandInterpreter(), env: childEnv() } : {};
          exec(command, execOptions, err => {
            if (!err) {
              options.onBrowserOpenSettled?.();
              return;
            }
            // Through a shell, a missing opener surfaces as exit status 127 rather than ENOENT.
            const missing = (err.code as unknown) === 127;
            const why = missing ? 'not found' : String(err.code ?? err.message);
            diag('ui_browser_open_failed', { error_class: missing ? 'not_found' : classifyError(err) },
              `promptargs: could not open a browser (${cmd}: ${why}); open ${url} manually`);
            options.onBrowserOpenSettled?.();
          });
        });
      }, options.openDelayMs ?? OPEN_DELAY_MS);
    }
  });

  const reportRejectedTotals = () => {
    if (rejectedHosts > 1) {
      diag('ui_host_rejected_total', { count: rejectedHosts }, `promptargs: rejected ${rejectedHosts} requests with unexpected Host headers in total`);
    }
    if (rejectedTokens > 1) {
      diag('ui_token_rejected_total', { count: rejectedTokens }, `promptargs: rejected ${rejectedTokens} requests without the access token in total`);
    }
  };

  // Ctrl+C is how the UI is normally stopped, and a signal ends the process
  // without a 'close' event. Report, then re-raise so the exit status is
  // unchanged; with another listener installed, shutdown is that caller's.
  const onSignal = (signal: NodeJS.Signals) => {
    if (process.listenerCount(signal) > 0) return;
    reportRejectedTotals();
    process.kill(process.pid, signal);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  server.on('close', () => {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    reportRejectedTotals();
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      diag('ui_start_error', { error_class: 'port_in_use' }, `Port ${port} is in use. Try: promptargs ui ${portInUseHint(port)}`);
      process.exit(1);
    }
    if (err.code === 'EACCES') {
      diag('ui_start_error', { error_class: classifyError(err) }, `Port ${port} needs elevated privileges (EACCES). Try: promptargs ui --port=${DEFAULT_PORT} or --port=0 to let the OS pick`);
      process.exit(1);
    }
    // Any other failure before the server is bound (EPERM where a sandbox
    // forbids listening, EADDRNOTAVAIL without loopback) is still a start
    // failure: report it as one so a PROMPTARGS_LOG=json support request has
    // an event line to match, then rethrow. No legacy text is passed, so the
    // default output, the stack trace and the exit status stay as they were.
    if (!listening) {
      diag('ui_start_error', { error_class: classifyError(err) });
    }
    throw err;
  });

  return server;
}
