export declare const CLI: string;
export interface RunResult {
    status: number | null;
    stdout: string;
    stderr: string;
}
export declare function runCli(args: string[], cwd: string, home: string): RunResult;
export declare const TTY_SHIM = "data:text/javascript,Object.defineProperty(process.stdin,\"isTTY\",{value:true})";
export declare function runCliAsTTY(args: string[], cwd: string, home: string): RunResult;
export declare function makeDirs(): {
    cwd: string;
    home: string;
};
