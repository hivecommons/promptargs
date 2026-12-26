/**
 * Resolve variable values: flags → auto-detect → defaults → ask.
 * Handles array expansion (comma-separated, globs, @file).
 */

import { createInterface } from 'node:readline';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { autodetect } from './autodetect.js';
import { UsageError } from './flags.js';
import { BACKSLASHES_BEFORE_COMMA, cartesian, hasGlobChars, splitUnescaped, zip } from './iterate.js';
import { diag, classifyError } from './log.js';
import type { TemplateVar } from './parser.js';

export interface ResolvedValues {
  values: Record<string, string>;
  iterations: Record<string, string>[];
  /** Names whose value was filled from the template default. */
  defaulted: Set<string>;
}

// Directories a glob value could not read while expanding. Paths are held
// only to deduplicate the count and never reach the diagnostic output; the
// first error is kept to classify the skip.
interface SkippedDirs {
  readonly paths: Set<string>;
  first?: unknown;
}

// ENOENT (missing path) and ENOTDIR (file in directory position) are ordinary
// non-matches and stay silent; anything else means files were dropped that
// the user believes were included, which deserves a diagnostic.
function noteUnreadableDir(skipped: SkippedDirs, dir: string, err: unknown): void {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') return;
  skipped.paths.add(dir);
  if (skipped.first === undefined) skipped.first = err;
}

// One diagnostic per value, mirroring loader_dir_unreadable: a legacy stderr
// line by default, a JSON line with a count and the error class under
// PROMPTARGS_LOG=json. Neither names the skipped directories.
function reportSkippedDirs(skipped: SkippedDirs): void {
  const count = skipped.paths.size;
  if (count === 0) return;
  const code = (skipped.first as NodeJS.ErrnoException | undefined)?.code;
  const plural = count === 1 ? 'directory' : 'directories';
  diag(
    'resolver_glob_dir_unreadable',
    { count, error_class: classifyError(skipped.first) },
    `promptargs: glob value skipped ${count} unreadable ${plural}${code === undefined ? '' : ` (${code})`}`,
  );
}

function expandPiece(piece: string, skipped: SkippedDirs): string[] {
  // Glob pattern — expanded in-process (never via a shell) to avoid
  // command injection through crafted values.
  if (hasGlobChars(piece)) {
    const files = expandGlob(piece, skipped);
    if (files.length > 0) return files;
    // Not a valid glob, treat as literal
  }
  return [piece];
}

// Backslash-before-comma escaping is documented beside splitUnescaped in
// iterate.ts, which the browser builder shares.
function unescapeCommas(raw: string): string {
  return raw.replace(BACKSLASHES_BEFORE_COMMA, (_, bs: string) => '\\'.repeat(bs.length >> 1) + ',');
}

function expandArrayValue(raw: string, varName?: string): string[] {
  // An empty value expands to nothing, like a separator-only or empty @file value
  if (raw === '') return [];

  // A bare '-' is a literal value, not stdin.
  if (raw === '-') return [raw];

  // One diagnostic per value, so every piece of a comma-separated or @file
  // value reports into the same collector.
  const skipped: SkippedDirs = { paths: new Set() };
  let expanded: string[];

  // @file — read lines from file
  if (raw.startsWith('@') && existsSync(raw.slice(1))) {
    const filePath = raw.slice(1);
    try {
      expanded = readFileSync(filePath, 'utf8')
        .split('\n')
        .map((l: string) => l.trim())
        .filter(Boolean)
        .map(unescapeCommas)
        .flatMap((l: string) => expandPiece(l, skipped));
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === 'EISDIR') {
        throw new UsageError(
          `Variable "${varName}": @${filePath} is a directory, not a file; pass @FILE with one value per line`,
        );
      }
      throw new UsageError(
        `Variable "${varName}": could not read @${filePath}: ${e.message}`,
      );
    }
  } else if (raw.includes(',')) {
    // Comma-separated: split first so each piece can be a glob
    expanded = splitUnescaped(raw).flatMap((piece: string) => expandPiece(piece, skipped));
  } else {
    expanded = expandPiece(raw, skipped);
  }

  reportSkippedDirs(skipped);
  return expanded;
}

function segmentToRegExp(segment: string): RegExp {
  const escaped = segment
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function descendantDirs(base: string, skipped: SkippedDirs): string[] {
  const out: string[] = [];
  const dir = base === '' ? '.' : base;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    noteUnreadableDir(skipped, dir, err);
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    const p = base === '' ? entry.name : join(base, entry.name);
    out.push(p, ...descendantDirs(p, skipped));
  }
  return out;
}

function filesIn(base: string, skipped: SkippedDirs): string[] {
  const dir = base === '' ? '.' : base;
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(e => !e.name.startsWith('.') && !e.isDirectory())
      .map(e => (base === '' ? e.name : join(base, e.name)));
  } catch (err) {
    noteUnreadableDir(skipped, dir, err);
    return [];
  }
}

function expandGlob(pattern: string, skipped: SkippedDirs): string[] {
  const absolute = pattern.startsWith('/');
  const segments = pattern.split('/').filter(Boolean);
  let bases: string[] = [absolute ? '/' : ''];

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const next: string[] = [];
    if (segment === '**') {
      // Consecutive ** segments behave as one
      if (segments[i + 1] === '**') continue;
      const trailing = i === segments.length - 1;
      for (const base of bases) {
        const dirs = [base, ...descendantDirs(base, skipped)];
        if (trailing) {
          // The relative cwd base ('' or '.') is not itself a value
          next.push(...dirs.filter(d => d !== '' && d !== '.'));
          for (const d of dirs) next.push(...filesIn(d, skipped));
        } else {
          next.push(...dirs);
        }
      }
    } else if (!segment.includes('*') && !segment.includes('?')) {
      for (const base of bases) {
        const p = base === '' ? segment : join(base, segment);
        try {
          statSync(p);
          next.push(p);
        } catch (err) {
          noteUnreadableDir(skipped, base === '' ? '.' : base, err);
        }
      }
    } else {
      const re = segmentToRegExp(segment);
      const matchHidden = segment.startsWith('.');
      for (const base of bases) {
        const dir = base === '' ? '.' : base;
        let entries: string[];
        try {
          entries = readdirSync(dir);
        } catch (err) {
          noteUnreadableDir(skipped, dir, err);
          continue;
        }
        for (const entry of entries) {
          if (!matchHidden && entry.startsWith('.')) continue;
          if (re.test(entry)) next.push(base === '' ? entry : join(base, entry));
        }
      }
    }
    bases = next;
    if (bases.length === 0) break;
  }

  return [...new Set(bases)].sort();
}

export async function resolve(
  vars: TemplateVar[],
  flags: Record<string, string>,
  interactive: boolean,
  cross = false,
): Promise<ResolvedValues> {
  const values = Object.create(null) as Record<string, string>;
  const arrayVars = Object.create(null) as Record<string, string[]>;
  const defaulted = new Set<string>();
  let hasArrays = false;

  for (const v of vars) {
    // 1. Check flags
    if (Object.hasOwn(flags, v.name)) {
      const expanded = expandArrayValue(flags[v.name], v.name);
      if (expanded.length > 1) {
        arrayVars[v.name] = expanded;
        hasArrays = true;
        continue;
      }
      // An empty expansion falls through as if the flag were absent
      if (expanded.length === 1) {
        values[v.name] = expanded[0];
        continue;
      }
    }

    // 2. Auto-detect
    const auto = autodetect(v.name);
    if (auto !== undefined) {
      values[v.name] = auto;
      continue;
    }

    // 3. Default
    if (v.defaultValue !== undefined) {
      values[v.name] = v.defaultValue;
      defaulted.add(v.name);
      continue;
    }

    // 4. Ask interactively
    if (interactive) {
      const answer = await ask(`  ${v.name}: `, v.name);
      const expanded = expandArrayValue(answer, v.name);
      if (expanded.length > 1) {
        arrayVars[v.name] = expanded;
        hasArrays = true;
      } else {
        values[v.name] = expanded[0] ?? '';
      }
    }
  }

  // Build iterations
  if (!hasArrays) {
    return { values, iterations: [values], defaulted };
  }

  const arrayNames = Object.keys(arrayVars);
  const iterations: Record<string, string>[] = [];
  const arrays = arrayNames.map(n => arrayVars[n]);
  const combos = cross ? cartesian(arrays) : zip(arrays);

  for (const combo of combos) {
    const iter = Object.assign(Object.create(null) as Record<string, string>, values);
    for (let j = 0; j < arrayNames.length; j++) {
      iter[arrayNames[j]] = combo[j];
    }
    iterations.push(iter);
  }

  return { values, iterations, defaulted };
}

function ask(prompt: string, name: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve, reject) => {
    let settled = false;
    // Fires on stdin EOF before an answer; without it the Promise never settles.
    rl.on('close', () => {
      if (settled) return;
      settled = true;
      reject(
        new UsageError(
          `Variable "${name}" has no value and stdin is closed; pass --${name}=<value> or give the blank a default`,
        ),
      );
    });
    rl.question(prompt, (answer: string) => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(answer.trim());
    });
  });
}
