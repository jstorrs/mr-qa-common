/**
 * The main thread's side of the Pyodide worker: reads the embedded assets out of the page, boots the worker with them,
 * and turns `call`s into promises of the bridge's JSON strings.
 */
import { takeAssets } from './embedded-assets';
import { isFromWorker, type BaseBridge, type BootStage, type BridgeCall, type FromWorker, type Generated, type ToWorker } from './pyodide-protocol';

/** Failure during startup and a crash after readiness are both terminal. */
type PythonTransition =
  | { readonly type: 'ready'; readonly contract: string }
  | { readonly type: 'failed' | 'crashed'; readonly reason: Error };

export type PythonState = { readonly type: 'booting' } | PythonTransition;

export type BootEvent =
  | PythonTransition
  | { readonly type: 'stage'; readonly name: BootStage; readonly elapsedMs: number }
  | { readonly type: 'refused'; readonly url: string }
  | { readonly type: 'violation'; readonly directive: string; readonly blocked: string };

export interface Python<B extends BaseBridge = BaseBridge> {
  /** Current lifecycle state, updated before the corresponding boot event is delivered. */
  readonly state: PythonState;
  /** Resolves with `contract_json()` once Python is ready; rejects when the boot fails. */
  readonly ready: Promise<string>;
  /** Run one bridge function; resolves with its JSON string, verbatim. */
  call(...call: BridgeCall<B>): Promise<string>;
  /** Simulate a scan. `onProgress` gets the fraction done, from a simulator that reports it. */
  generate(args: readonly string[], onProgress?: (fraction: number) => void): Promise<Generated>;
}

type Answer = string | Generated;
type Pending = { readonly resolve: (v: Answer) => void; readonly reject: (e: Error) => void; readonly onProgress?: (fraction: number) => void };

/** `createWorker` makes the project's own worker, which calls `serveBridge` (pyodide-worker.ts). */
export const startPython = <B extends BaseBridge = BaseBridge>(createWorker: () => Worker, onEvent: (event: BootEvent) => void): Python<B> => {
  const pending = new Map<number, Pending>();
  let nextId = 0;
  let state: PythonState = { type: 'booting' };
  let resolveReady!: (contract: string) => void;
  let rejectReady!: (e: Error) => void;
  const ready = new Promise<string>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  let worker: Worker | undefined;
  /** The worker cannot be relied on any more: report it once, reject everything waiting, stop the worker. */
  const fatal = (message: string): void => {
    if ('reason' in state) return;
    const reason = new Error(message);
    state = { type: state.type === 'ready' ? 'crashed' : 'failed', reason };
    rejectReady(reason);
    for (const p of pending.values()) p.reject(reason);
    pending.clear();
    worker?.terminate();
    onEvent(state);
  };

  const settle = (id: number, outcome: { value: Answer } | { error: Error }): void => {
    const p = pending.get(id);
    if (!p) {
      fatal(`The Python worker answered call ${id}, which the page is not waiting for.`);
      return;
    }
    pending.delete(id);
    if ('value' in outcome) p.resolve(outcome.value);
    else p.reject(outcome.error);
  };

  const handle = (message: FromWorker): void => {
    switch (message.type) {
      case 'stage':
      case 'refused':
      case 'violation':
        onEvent(message);
        return;
      case 'ready':
        if (state.type !== 'booting') {
          fatal('The Python worker reported ready twice.');
          return;
        }
        state = { type: 'ready', contract: message.contract };
        resolveReady(message.contract);
        onEvent(state);
        return;
      case 'result':
        settle(message.id, { value: message.value });
        return;
      case 'progress':
        pending.get(message.id)?.onProgress?.(message.value);
        return;
      case 'generated': {
        const { summary, pixels, archive } = message;
        settle(message.id, { value: { summary, pixels, archive } });
        return;
      }
      case 'error':
        if (message.id === undefined) fatal(message.message);
        else settle(message.id, { error: new Error(message.message) });
        return;
    }
  };

  try {
    worker = createWorker();
    worker.addEventListener('error', (e) => fatal(`The Python worker failed: ${e.message || 'unknown error'}`));
    worker.addEventListener('messageerror', () => fatal('The page could not read a message from the Python worker.'));
    worker.addEventListener('message', (e: MessageEvent<unknown>) => {
      const message: unknown = e.data;
      if (isFromWorker(message)) handle(message);
      else fatal('The Python worker sent a message the page does not understand.');
    });
    // Cloned, not transferred: strings cannot be transferred, and the page has already dropped its copy.
    const boot: ToWorker = { type: 'boot', assets: takeAssets() };
    worker.postMessage(boot);
  } catch (e) {
    fatal(`The Python worker could not start: ${e instanceof Error ? e.message : String(e)}`);
  }

  /** Post one request once Python is ready; the promise settles with its answer. */
  const request = async (message: (id: number) => object, onProgress?: Pending['onProgress']): Promise<Answer> => {
    await ready;
    if ('reason' in state) throw state.reason;
    const id = nextId++;
    return new Promise<Answer>((resolve, reject) => {
      worker!.postMessage(message(id)); // ready resolved, so the worker exists; a DataCloneError rejects this request only
      pending.set(id, { resolve, reject, ...(onProgress ? { onProgress } : {}) });
    });
  };
  const call = async (...[fn, args]: BridgeCall<B>): Promise<string> => (await request((id) => ({ type: 'call', id, fn, args }))) as string;
  const generate = async (args: readonly string[], onProgress?: (fraction: number) => void): Promise<Generated> =>
    (await request((id) => ({ type: 'generate', id, args }), onProgress)) as Generated;
  return { get state() { return state; }, ready, call, generate };
};
