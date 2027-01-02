import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const CLI = join(__dirname, 'cli.js');

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export function runCli(args: string[], cwd: string, home: string): RunResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
    // A CLI that unexpectedly starts the UI server would otherwise block the
    // suite until the CI job timeout; fail the test instead.
    timeout: 30_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Spawning cannot allocate a pty portably, so cli.js only ever sees a piped
// stdin here. This preloads a one-line module that reports stdin as a TTY, so
// the `interactive` condition in cli.ts is reached with isTTY === true and
// the asked-vs-not-asked decision becomes observable: with stdin at EOF, the
// ask path fails fast with the "stdin is closed" diagnostic.
export const TTY_SHIM = 'data:text/javascript,Object.defineProperty(process.stdin,"isTTY",{value:true})';

export function runCliAsTTY(args: string[], cwd: string, home: string): RunResult {
  const result = spawnSync(process.execPath, ['--import', TTY_SHIM, CLI, ...args], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
    input: '',
    timeout: 30_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Each test gets an isolated cwd and HOME so ~/.prompts and ./.prompts
// from the host machine never leak into template resolution.
export function makeDirs(): { cwd: string; home: string } {
  const base = mkdtempSync(join(tmpdir(), 'promptargs-cli-test-'));
  const cwd = join(base, 'work');
  const home = join(base, 'home');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(home, { recursive: true });
  return { cwd, home };
}
