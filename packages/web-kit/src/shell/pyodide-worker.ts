/// <reference lib="webworker" />
/**
 * The body of a project's Pyodide worker: a classic (iife) worker from a blob URL (`?worker&inline`), long-lived, one
 * per page. The project's own worker file only calls `serveBridge` with its bridge.
 *
 * `boot` carries every embedded asset as base64. The worker decodes them, serves them to Pyodide through a `fetch` shim
 * that refuses everything else, starts Pyodide, loads the Pyodide packages from the vendored lock file, unpacks nibabel
 * and the workspace wheels into site-packages (no resolver: scripts/web_vendor.py checked their requirements), imports
 * the project's bridge module and posts `ready` with `contract_json()`. Then each `call` runs one bridge function; its JSON
 * string is posted verbatim. See the projects' web/README.md, "Boot path", for how pyodide.asm.mjs is loaded.
 */
import { bootPyodide, decodeAssets } from './pyodide-boot'; // first: it answers Pyodide's worker-type probe
import type { PyodideAPI } from 'pyodide';
import type { PyCallable, PyProxy } from 'pyodide/ffi';
import { isToWorker, type ArgumentChecks, type BaseBridge, type BootStage, type FromWorker } from './pyodide-protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker): void => self.postMessage(message);

const errorMessage = (e: unknown, id?: number): FromWorker => {
  const base = { type: 'error' as const, message: e instanceof Error ? e.message : String(e) };
  return { ...base, ...(id === undefined ? {} : { id }) };
};

self.addEventListener('securitypolicyviolation', (e) => {
  const v = e as SecurityPolicyViolationEvent;
  post({ type: 'violation', directive: v.effectiveDirective, blocked: v.blockedURI });
});

export interface BridgeOptions<B extends BaseBridge> {
  /** The Python module whose functions the page calls, e.g. `acrqa_web.bridge`. */
  readonly module: string;
  /** Python that imports what the first call needs, so that call is warm. */
  readonly warmUp: string;
  readonly checks: ArgumentChecks<B>;
}

let bridge: PyProxy | undefined;
let py: PyodideAPI | undefined;

const boot = async (decoding: ReturnType<typeof decodeAssets>, moduleName: string, warmUp: string): Promise<void> => {
  const t0 = performance.now();
  const stage = (name: BootStage): void => post({ type: 'stage', name, elapsedMs: performance.now() - t0 });

  const { pyodide, releaseAssets } = await bootPyodide(decoding, { onStage: stage, onRefused: (url) => post({ type: 'refused', url }) });

  pyodide.runPython(warmUp);
  const module = pyodide.pyimport(moduleName);
  const contract = (module['contract_json'] as PyCallable)() as unknown;
  if (typeof contract !== 'string') throw new Error(`contract_json returned ${typeof contract}`);
  stage('import');

  releaseAssets(); // the boot is the only reader
  [py, bridge] = [pyodide, module];
  stage('ready');
  post({ type: 'ready', contract });
};

const call = (message: { readonly id: number; readonly fn: string; readonly args: readonly unknown[] }): void => {
  const [pyodide, module] = [py, bridge];
  if (!pyodide || !module) {
    post({ type: 'error', id: message.id, message: 'Python is not ready' });
    return;
  }
  const args: unknown[] = [];
  try {
    for (const a of message.args) args.push(pyodide.toPy(a));
    const value = (module[message.fn] as PyCallable)(...args) as unknown;
    if (typeof value !== 'string') throw new Error(`${message.fn} returned ${typeof value}, not a string`);
    post({ type: 'result', id: message.id, value });
  } catch (e) {
    post(errorMessage(e, message.id));
  } finally {
    for (const a of args) if (a instanceof pyodide.ffi.PyProxy) a.destroy();
  }
};

/** The `id` of a message that failed the guard, when it has a usable one, so only that call fails. */
const idOf = (x: unknown): number | undefined => {
  const id = typeof x === 'object' && x !== null ? (x as Record<string, unknown>)['id'] : undefined;
  return Number.isSafeInteger(id) ? (id as number) : undefined;
};

/** Answer the page's messages with `module`'s functions. Call it once, at the top of the worker. */
export const serveBridge = <B extends BaseBridge>({ module, warmUp, checks }: BridgeOptions<B>): void => {
  let booted = false;
  self.addEventListener('message', (e: MessageEvent<unknown>) => {
    const message = e.data;
    if (!isToWorker(message, checks)) {
      post(errorMessage(new Error('the Python worker received a message it does not understand'), idOf(message)));
      return;
    }
    if (message.type === 'call') {
      call(message as { readonly id: number; readonly fn: string; readonly args: readonly unknown[] });
      return;
    }
    if (booted) {
      post({ type: 'error', message: 'the Python worker was booted twice' });
      return;
    }
    booted = true;
    boot(decodeAssets(message.assets), module, warmUp).catch((err: unknown) => post(errorMessage(err)));
  });
};
