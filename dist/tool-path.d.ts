/**
 * Locate external tools (git, gh) as absolute paths and run them without a
 * shell. Only absolute PATH entries are searched: the working directory and
 * relative or empty PATH entries never are.
 */
export interface ToolContext {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    isExecutable?: (path: string) => boolean;
}
/** Reads an environment variable; Windows names are case-insensitive (`Path`). */
export declare function envValue(env: NodeJS.ProcessEnv, name: string, platform?: NodeJS.Platform): string | undefined;
export declare function isAbsoluteDir(dir: string, platform?: NodeJS.Platform): boolean;
/** The absolute directories on PATH, in order. */
export declare function searchDirs(env: NodeJS.ProcessEnv, platform?: NodeJS.Platform): string[];
/** PATHEXT, lower-cased, limited to the extensions this module can start. */
export declare function executableExtensions(env: NodeJS.ProcessEnv): string[];
export declare function isExecutableFile(path: string, platform?: NodeJS.Platform): boolean;
/**
 * The absolute path of `name`, or undefined when no absolute PATH directory
 * holds it. `name` must be a bare file name.
 */
export declare function resolveExecutable(name: string, context?: ToolContext): string | undefined;
/**
 * resolveExecutable against the live process, remembered until PATH or
 * PATHEXT changes.
 */
export declare function findTool(name: string): string | undefined;
/** The Windows command interpreter as an absolute path, if one can be found. */
export declare function windowsCommandInterpreter(context?: ToolContext): string | undefined;
/**
 * The environment for a child process: unchanged (undefined, so the child
 * inherits) except on Windows, where bare-name lookups are limited to PATH.
 */
export declare function childEnv(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): NodeJS.ProcessEnv | undefined;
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
export declare function buildInvocation(file: string, args: readonly string[], context?: ToolContext): Invocation | undefined;
export interface RunToolOptions {
    timeout?: number;
    maxBuffer?: number;
}
type ExecFile = (file: string, args: string[], options: Record<string, unknown>) => string;
export interface RunToolContext extends ToolContext {
    find?: (name: string) => string | undefined;
    exec?: ExecFile;
}
/**
 * Runs `name` with `args` (no shell) and returns its stdout, or undefined
 * when the tool is not installed or cannot be started (reported once). Throws what execFileSync throws when the
 * tool runs and fails.
 */
export declare function runTool(name: string, args: readonly string[], options?: RunToolOptions, context?: RunToolContext): string | undefined;
export {};
