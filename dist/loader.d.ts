/**
 * Find and load prompt templates from .prompts/ directories.
 */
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
export type ProjectPromptsDirStatus = {
    kind: 'missing';
} | {
    kind: 'symlink';
} | {
    kind: 'not-a-dir';
} | {
    kind: 'unreadable';
    error: unknown;
} | {
    kind: 'ok';
};
export declare function projectPromptsDirStatus(dir: string): ProjectPromptsDirStatus;
export declare function loadTemplates(cwd?: string): PromptTemplate[];
export declare function findTemplate(name: string, cwd?: string): PromptTemplate | undefined;
