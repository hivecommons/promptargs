/**
 * Locate external tools (git, gh) as absolute paths and run them without a
 * shell. Only absolute PATH entries are searched: the working directory and
 * relative or empty PATH entries never are.
 */

import { execFileSync } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { diag } from './log.js';

const WINDOWS = 'win32';

// What execvp falls back to when PATH is unset (see child_process docs).
const POSIX_DEFAULT_PATH = '/usr/bin:/bin';
const WINDOWS_DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

// The extensions this module can start: binaries directly, batch files
// through the command interpreter. Other PATHEXT entries (.VBS, .JS, .MSC)
// need a file association and are skipped.
const BINARY_EXTENSIONS = new Set(['.com', '.exe']);
const BATCH_EXTENSIONS = new Set(['.bat', '.cmd']);

// A drive-letter path (C:\tools) or a UNC path (\\server\share). `\tools`
// and `C:tools` depend on the current drive or directory, so they do not
// count as absolute here.
const WINDOWS_ABSOLUTE_PATTERN = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/;

// Arguments handed to a batch file travel through the command interpreter's
// own parser; only plain words are passed that way.
const BATCH_SAFE_ARGUMENT_PATTERN = /^[A-Za-z0-9_.:=\/-]+$/;
// `%` expands variables even inside double quotes, and a double quote cannot
// be escaped inside a quoted path.
const BATCH_UNSAFE_PATH_PATTERN = /[%"]/;

// Tells the Windows command interpreter to look up bare command names on
// PATH only.
const NO_CWD_LOOKUP_ENV = 'NoDefaultCurrentDirectoryInExePath';

export interface ToolContext {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  isExecutable?: (path: string) => boolean;
}

/** Reads an environment variable; Windows names are case-insensitive (`Path`). */
export function envValue(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform !== WINDOWS) return env[name];
  const wanted = name.toUpperCase();
  const key = Object.keys(env).find(k => k.toUpperCase() === wanted);
  return key === undefined ? undefined : env[key];
}

export function isAbsoluteDir(dir: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === WINDOWS ? WINDOWS_ABSOLUTE_PATTERN.test(dir) : posix.isAbsolute(dir);
}

/** The absolute directories on PATH, in order. */
export function searchDirs(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string[] {
  const windows = platform === WINDOWS;
  const raw = envValue(env, 'PATH', platform) ?? (windows ? '' : POSIX_DEFAULT_PATH);
  return raw
    .split(windows ? win32.delimiter : posix.delimiter)
    // Windows allows an entry to be wrapped in double quotes.
    .map(entry => (windows ? entry.replace(/^"(.*)"$/, '$1') : entry))
    .filter(entry => isAbsoluteDir(entry, platform));
}

/** PATHEXT, lower-cased, limited to the extensions this module can start. */
export function executableExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = envValue(env, 'PATHEXT', WINDOWS) || WINDOWS_DEFAULT_PATHEXT;
  const extensions = raw
    .split(win32.delimiter)
    .map(ext => ext.trim().toLowerCase())
    .filter(ext => BINARY_EXTENSIONS.has(ext) || BATCH_EXTENSIONS.has(ext));
  return [...new Set(extensions)];
}

export function isExecutableFile(path: string, platform: NodeJS.Platform = process.platform): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    // Windows has no execute bit; the extension decides.
    if (platform !== WINDOWS) accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function executableCheck(context: ToolContext, platform: NodeJS.Platform): (path: string) => boolean {
  return context.isExecutable ?? (path => isExecutableFile(path, platform));
}

/**
 * The absolute path of `name`, or undefined when no absolute PATH directory
 * holds it. `name` must be a bare file name.
 */
export function resolveExecutable(name: string, context: ToolContext = {}): string | undefined {
  const platform = context.platform ?? process.platform;
  const env = context.env ?? process.env;
  const isExecutable = executableCheck(context, platform);
  if (name === '' || /[\\/]/.test(name)) return undefined;

  if (platform !== WINDOWS) {
    for (const dir of searchDirs(env, platform)) {
      const candidate = posix.join(dir, name);
      if (isExecutable(candidate)) return candidate;
    }
    return undefined;
  }

  const ownExtension = win32.extname(name).toLowerCase();
  const startable = BINARY_EXTENSIONS.has(ownExtension) || BATCH_EXTENSIONS.has(ownExtension);
  const suffixes = startable ? [''] : executableExtensions(env);
  for (const dir of searchDirs(env, platform)) {
    for (const suffix of suffixes) {
      const candidate = win32.join(dir, name + suffix);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

interface CachedLookup {
  key: string;
  path: string | undefined;
}

const lookups = new Map<string, CachedLookup>();

/**
 * resolveExecutable against the live process, remembered until PATH or
 * PATHEXT changes.
 */
export function findTool(name: string): string | undefined {
  const platform = process.platform;
  const key = [platform, envValue(process.env, 'PATH', platform), envValue(process.env, 'PATHEXT', platform)].join('\0');
  const cached = lookups.get(name);
  if (cached?.key === key) return cached.path;
  const path = resolveExecutable(name);
  lookups.set(name, { key, path });
  return path;
}

/** The Windows command interpreter as an absolute path, if one can be found. */
export function windowsCommandInterpreter(context: ToolContext = {}): string | undefined {
  const env = context.env ?? process.env;
  const isExecutable = executableCheck(context, WINDOWS);
  const comspec = envValue(env, 'ComSpec', WINDOWS);
  if (comspec && isAbsoluteDir(comspec, WINDOWS) && isExecutable(comspec)) return comspec;
  const systemRoot = envValue(env, 'SystemRoot', WINDOWS);
  if (systemRoot && isAbsoluteDir(systemRoot, WINDOWS)) {
    const candidate = win32.join(systemRoot, 'System32', 'cmd.exe');
    if (isExecutable(candidate)) return candidate;
  }
  return resolveExecutable('cmd.exe', { platform: WINDOWS, env, isExecutable });
}

/**
 * The environment for a child process: unchanged (undefined, so the child
 * inherits) except on Windows, where bare-name lookups are limited to PATH.
 */
export function childEnv(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv | undefined {
  return platform === WINDOWS ? { ...env, [NO_CWD_LOOKUP_ENV]: '1' } : undefined;
}

export interface Invocation {
  file: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

/**
 * How to start the resolved `file`. Binaries start directly. A Windows batch
 * file cannot be started on its own, so it goes through the command
 * interpreter, itself resolved to an absolute path; undefined when that
 * cannot be done with plain quoting.
 */
export function buildInvocation(file: string, args: readonly string[], context: ToolContext = {}): Invocation | undefined {
  const platform = context.platform ?? process.platform;
  if (platform !== WINDOWS || !BATCH_EXTENSIONS.has(win32.extname(file).toLowerCase())) {
    return { file, args: [...args] };
  }
  if (BATCH_UNSAFE_PATH_PATTERN.test(file) || !args.every(arg => BATCH_SAFE_ARGUMENT_PATTERN.test(arg))) return undefined;
  const interpreter = windowsCommandInterpreter(context);
  if (interpreter === undefined) return undefined;
  const commandLine = [`"${file}"`, ...args].join(' ');
  // With /s the interpreter strips the outer pair of quotes and runs the rest
  // as written, so the quoted path survives.
  return { file: interpreter, args: ['/d', '/s', '/c', `"${commandLine}"`], windowsVerbatimArguments: true };
}

export interface RunToolOptions {
  timeout?: number;
  maxBuffer?: number;
}

type ExecFile = (file: string, args: string[], options: Record<string, unknown>) => string;

export interface RunToolContext extends ToolContext {
  find?: (name: string) => string | undefined;
  exec?: ExecFile;
}

const defaultExec: ExecFile = (file, args, options) =>
  execFileSync(file, args, { ...options, encoding: 'utf8' });

const reportedUnstartable = new Set<string>();

// The tool was found but cannot be started (an unsafe batch shim path or no
// command interpreter), which is not the same as "not installed". Said once
// per tool; only the tool name is logged, never a path or argument.
function reportUnstartable(name: string): void {
  if (reportedUnstartable.has(name)) return;
  reportedUnstartable.add(name);
  diag(
    'tool_unstartable',
    { status: name, error_class: 'unknown' },
    `promptargs: ${name} was found but cannot be started; auto-detected values from it will be missing`,
  );
}

/**
 * Runs `name` with `args` (no shell) and returns its stdout, or undefined
 * when the tool is not installed or cannot be started (reported once). Throws what execFileSync throws when the
 * tool runs and fails.
 */
export function runTool(name: string, args: readonly string[], options: RunToolOptions = {}, context: RunToolContext = {}): string | undefined {
  const platform = context.platform ?? process.platform;
  const file = (context.find ?? findTool)(name);
  if (file === undefined) return undefined;
  const invocation = buildInvocation(file, args, { ...context, platform });
  if (invocation === undefined) {
    reportUnstartable(name);
    return undefined;
  }
  const exec = context.exec ?? defaultExec;
  return exec(invocation.file, invocation.args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
    env: childEnv(context.env ?? process.env, platform),
    ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
}
