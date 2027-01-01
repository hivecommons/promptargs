/**
 * Find and load prompt templates from .prompts/ directories.
 */

import { readFileSync, readdirSync, existsSync, statSync, lstatSync, realpathSync } from 'node:fs';
import { join, basename, extname, sep } from 'node:path';
import { homedir } from 'node:os';
import { UsageError } from './flags.js';
import { diag, classifyError } from './log.js';
import { sanitizeForTerminal } from './sanitize.js';

const PROJECT_DIR = '.prompts';
const USER_DIR = join(homedir(), '.prompts');

export interface PromptTemplate {
  name: string;
  content: string;
  path: string;
  source: 'project' | 'user';
  /** Set when the file could not be read; content is then empty. */
  error?: string;
}

/**
 * What the project `.prompts` entry at `dir` is, under the one rule shared by
 * the read path (the loader) and the write path (`promptargs init`): the
 * project entry must be a real directory, never a symlink. lstat is used so a
 * link — dangling or not — is seen as a link rather than followed.
 *
 * A symlink is reported here, once, with the `loader_dir_symlink` diagnostic
 * so both commands refuse it with the same message; every other outcome is
 * left to the caller, which decides how its command exits.
 */
export type ProjectPromptsDirStatus =
  | { kind: 'missing' }
  | { kind: 'symlink' }
  | { kind: 'not-a-dir' }
  | { kind: 'unreadable'; error: unknown }
  | { kind: 'ok' };

export function projectPromptsDirStatus(dir: string): ProjectPromptsDirStatus {
  let stats;
  try {
    stats = lstatSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'unreadable', error: err };
  }
  if (stats.isSymbolicLink()) {
    diag('loader_dir_symlink', { status: 'refused' }, sanitizeForTerminal(`promptargs: ${dir} is a symlink; the project .prompts directory must be a real directory`));
    return { kind: 'symlink' };
  }
  return stats.isDirectory() ? { kind: 'ok' } : { kind: 'not-a-dir' };
}

function loadFromDir(dir: string, source: 'project' | 'user'): PromptTemplate[] {
  // The per-file escape check below trusts the resolved directory as its root,
  // so a checked-out repo must not be able to replace the project .prompts
  // entry itself with a link to somewhere else on the machine. ~/.prompts is
  // the user's own and may be a link. lstat runs before existsSync (which
  // follows links) so a dangling project link is explained rather than skipped.
  if (source === 'project') {
    const status = projectPromptsDirStatus(dir);
    if (status.kind === 'missing' || status.kind === 'symlink') return [];
    if (status.kind === 'unreadable') {
      const err = status.error;
      const msg = err instanceof Error ? err.message : String(err);
      diag('loader_dir_unreadable', { error_class: classifyError(err) }, sanitizeForTerminal(`promptargs: cannot stat ${dir}: ${msg}`));
      return [];
    }
    // 'not-a-dir' falls through: readdirSync below reports it as unreadable.
  }

  if (!existsSync(dir)) return [];

  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    diag('loader_dir_unreadable', { error_class: classifyError(err) }, sanitizeForTerminal(`promptargs: cannot read ${dir}: ${msg}`));
    return [];
  }

  // Symlinked templates must resolve to a file inside this .prompts dir; a
  // cloned repo must not be able to make `promptargs x` read ~/.ssh/id_rsa.
  let realDir: string;
  try {
    realDir = realpathSync(dir);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    diag('loader_dir_unreadable', { error_class: classifyError(err) }, sanitizeForTerminal(`promptargs: cannot resolve ${dir}: ${msg}`));
    return [];
  }
  const realDirPrefix = realDir.endsWith(sep) ? realDir : realDir + sep;

  const templates: PromptTemplate[] = [];
  // Dangling links and *.md entries that are not files are skipped without a
  // message; count them so PROMPTARGS_LOG=json can say the skip happened.
  let skipped = 0;
  for (const entry of entries) {
    const f = entry.name;
    if (!f.endsWith('.md')) continue;
    const path = join(dir, f);
    const isLink = entry.isSymbolicLink();
    try {
      const isFile = isLink ? statSync(path).isFile() : entry.isFile();
      if (!isFile) {
        skipped++;
        continue;
      }
    } catch {
      skipped++;
      continue; // dangling symlink
    }
    const template: PromptTemplate = { name: basename(f, extname(f)), content: '', path, source };
    try {
      if (isLink) {
        const target = realpathSync(path);
        if (!target.startsWith(realDirPrefix)) {
          template.error = `symlink target ${target} is outside ${dir}; templates must stay inside the .prompts directory`;
          templates.push(template);
          continue;
        }
      }
      template.content = readFileSync(path, 'utf8');
    } catch (err) {
      template.error = err instanceof Error ? err.message : String(err);
    }
    templates.push(template);
  }
  if (skipped > 0) diag('loader_entries_skipped', { status: source, count: skipped });
  return templates;
}

export function loadTemplates(cwd?: string): PromptTemplate[] {
  const projectDir = join(cwd || process.cwd(), PROJECT_DIR);
  const projectTemplates = loadFromDir(projectDir, 'project');
  const userTemplates = loadFromDir(USER_DIR, 'user');

  // Project templates override user templates with same name
  const byName = new Map<string, PromptTemplate>();
  for (const t of userTemplates) byName.set(t.name, t);
  for (const t of projectTemplates) byName.set(t.name, t);

  // readdirSync order is filesystem-specific (hash order on ext4), so sort
  // by name to keep `list` output stable across machines.
  return Array.from(byName.values()).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function findTemplate(name: string, cwd?: string): PromptTemplate | undefined {
  const tpl = loadTemplates(cwd).find(t => t.name === name);
  if (tpl?.error) {
    throw new UsageError(`Template "${tpl.name}" at ${tpl.path} could not be read: ${tpl.error}`);
  }
  return tpl;
}
