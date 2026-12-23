/** Replaced at build time (vite `define`, vite.config.mjs) with the dcm2niix version found in the bundled wasm, e.g. `v1.0.20260724`. */
declare const __DCM2NIIX_VERSION__: string;
/** Minimal typing for the Emscripten glue aliased in vite.config.mjs. */
declare module '@dcm2niix-glue' {
  export interface Dcm2niixFS {
    mkdir(path: string): void;
    /** `canOwn`: the FS keeps `data` as the file's contents instead of copying it. */
    writeFile(path: string, data: Uint8Array, opts?: { canOwn?: boolean }): void;
    readFile(path: string): Uint8Array;
    readdir(path: string): string[];
    unlink(path: string): void;
    stat(path: string): { mode: number };
    isDir(mode: number): boolean;
  }
  export interface Dcm2niixModule {
    FS: Dcm2niixFS;
    callMain(args: string[]): number;
  }
  export interface Dcm2niixOptions {
    print?: (text: string) => void;
    printErr?: (text: string) => void;
    /** The compiled module's bytes; with them the glue fetches nothing. */
    wasmBinary?: ArrayBuffer;
  }
  const Module: (options?: Dcm2niixOptions) => Promise<Dcm2niixModule>;
  export default Module;
}
/** pyodide.asm.mjs ships no types. Its default export is what `loadPyodide`'s `createPyodideModule` option takes. */
declare module 'pyodide/pyodide.asm.mjs' {
  import type { loadPyodide } from 'pyodide';
  const createPyodideModule: NonNullable<NonNullable<Parameters<typeof loadPyodide>[0]>['createPyodideModule']>;
  export default createPyodideModule;
}
