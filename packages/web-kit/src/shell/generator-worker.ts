/// <reference lib="webworker" />
/**
 * The body of a generator page's Pyodide worker: classic, from a blob URL, one per page, as `serveBridge`'s is. It
 * imports the project's Python module and runs its `generate`, one scan at a time.
 *
 * `generate(*args)` takes text and returns an object with `summary_json` (text), `pixels` (little-endian uint16 images
 * laid end to end) and `archive` (the ZIP), both `bytes`. With `reportsProgress` it also takes a last argument, a
 * function to call with the fraction done.
 */
import { bootPyodide, decodeAssets } from './pyodide-boot'; // first: it answers Pyodide's worker-type probe
import type { PyCallable, PyProxy } from 'pyodide/ffi';
import type { FromGenerator, ToGenerator } from './generator-protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromGenerator, transfer: Transferable[] = []): void => self.postMessage(message, transfer);
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface GeneratorOptions {
  /** The Python module with `generate`, e.g. `acrphantom.page`. */
  readonly module: string;
  readonly reportsProgress?: boolean;
}

/** Copy a Python `bytes` out of the interpreter's memory into a buffer that can be transferred. */
const toBuffer = (bytes: PyProxy): ArrayBuffer => {
  try {
    const view = bytes.toJs() as Uint8Array;
    return view.slice().buffer as ArrayBuffer;
  } finally {
    bytes.destroy();
  }
};

/** Answer the page's messages with `module`. Call it once, at the top of the worker. */
export const serveGenerator = ({ module, reportsProgress = false }: GeneratorOptions): void => {
  let page: PyProxy | undefined;

  const boot = async (decoding: ReturnType<typeof decodeAssets>): Promise<void> => {
    const { pyodide, releaseAssets } = await bootPyodide(decoding, {
      onStage: (name) => post({ type: 'stage', name }),
      onRefused: (url) => post({ type: 'refused', url }),
    });
    page = pyodide.pyimport(module);
    post({ type: 'stage', name: 'import' });
    releaseAssets();
    post({ type: 'ready' });
  };

  const generate = (args: readonly string[]): void => {
    if (!page) throw new Error('Python is not ready');
    const progress = (value: number): void => post({ type: 'progress', value });
    const made = (page['generate'] as PyCallable)(...args, ...(reportsProgress ? [progress] : [])) as PyProxy;
    try {
      const pixels = toBuffer(made['pixels'] as PyProxy);
      const archive = toBuffer(made['archive'] as PyProxy);
      post({ type: 'generated', summary: made['summary_json'] as string, pixels, archive }, [pixels, archive]);
    } finally {
      made.destroy();
    }
  };

  self.addEventListener('securitypolicyviolation', (e) => {
    const v = e as SecurityPolicyViolationEvent;
    post({ type: 'violation', directive: v.effectiveDirective, blocked: v.blockedURI });
  });
  self.addEventListener('message', (e: MessageEvent<ToGenerator>) => {
    const message = e.data;
    if (message.type === 'boot') {
      boot(decodeAssets(message.assets)).catch((err: unknown) => post({ type: 'failed', message: text(err) }));
      return;
    }
    try {
      generate(message.args);
    } catch (err) {
      post({ type: 'rejected', message: text(err) });
    }
  });
};
