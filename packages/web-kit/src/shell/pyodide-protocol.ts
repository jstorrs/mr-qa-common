/** Messages between the main thread and the Pyodide worker. Pure types plus two guards; no DOM. */
import { isEncodedAsset, type EncodedAsset } from '../core/assets';

export type ImageArgs = readonly [nifti: Uint8Array, sidecar: Uint8Array | null, stem: string];

/** The bridge functions every project has. A project adds its own by extending this. Each returns a JSON string, passed on verbatim. */
export interface BaseBridge {
  analyze_json: ImageArgs;
  names_json: readonly [files: Map<string, Uint8Array>];
  document_json: readonly [results: readonly string[]];
  contract_json: readonly [];
}
export type BridgeFn<B extends BaseBridge = BaseBridge> = keyof B & string;
export type BridgeCall<B extends BaseBridge = BaseBridge> = { [F in BridgeFn<B>]: [fn: F, args: B[F]] }[BridgeFn<B>];
export type CallMessage<B extends BaseBridge = BaseBridge> = {
  [F in BridgeFn<B>]: { readonly type: 'call'; readonly id: number; readonly fn: F; readonly args: B[F] };
}[BridgeFn<B>];

/** Boot stages, in order. Each is reported when it ends, with the milliseconds since the boot began. */
export type BootStage = 'decode' | 'runtime' | 'packages' | 'wheels' | 'import' | 'ready';
export const BOOT_STAGES: readonly BootStage[] = ['decode', 'runtime', 'packages', 'wheels', 'import', 'ready'];

/** Main thread to worker. `boot` once, first; `call` after `ready`. `args` are converted with `pyodide.toPy`. */
export type ToWorker<B extends BaseBridge = BaseBridge> =
  | { readonly type: 'boot'; readonly assets: readonly EncodedAsset[] }
  | CallMessage<B>;

export type FromWorker =
  | { readonly type: 'stage'; readonly name: BootStage; readonly elapsedMs: number }
  | { readonly type: 'ready'; readonly contract: string }
  | { readonly type: 'result'; readonly id: number; readonly value: string }
  /** `id` is absent for a boot failure or a message the worker could not read. */
  | { readonly type: 'error'; readonly id?: number; readonly message: string }
  /** The fetch shim refused a request (the boot carries on; Pyodide reports the failure if it needed the file). */
  | { readonly type: 'refused'; readonly url: string }
  /** A `securitypolicyviolation` inside the worker. */
  | { readonly type: 'violation'; readonly directive: string; readonly blocked: string };

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isId = (x: unknown): x is number => Number.isSafeInteger(x);
const isStage = (x: unknown): x is BootStage => BOOT_STAGES.includes(x as BootStage);

export const imageArgs = (args: readonly unknown[]): boolean =>
  args.length === 3 && args[0] instanceof Uint8Array && (args[1] === null || args[1] instanceof Uint8Array) && typeof args[2] === 'string';

/** Whether the arguments of each bridge function are what it takes. */
export type ArgumentChecks<B extends BaseBridge = BaseBridge> = Readonly<Record<BridgeFn<B>, (args: readonly unknown[]) => boolean>>;

export const baseArguments: ArgumentChecks = {
  analyze_json: imageArgs,
  names_json: (args) => {
    if (args.length !== 1 || !(args[0] instanceof Map)) return false;
    for (const [name, bytes] of args[0]) if (typeof name !== 'string' || !(bytes instanceof Uint8Array)) return false;
    return true;
  },
  document_json: (args) => {
    if (args.length !== 1 || !Array.isArray(args[0])) return false;
    for (const text of args[0]) if (typeof text !== 'string') return false;
    return true;
  },
  contract_json: (args) => args.length === 0,
};

export const isBridgeFn = <B extends BaseBridge>(x: unknown, checks: ArgumentChecks<B>): x is BridgeFn<B> =>
  typeof x === 'string' && Object.hasOwn(checks, x);

export const isToWorker = <B extends BaseBridge>(x: unknown, checks: ArgumentChecks<B>): x is ToWorker<B> => {
  if (!isRecord(x)) return false;
  switch (x['type']) {
    case 'boot':
      return Array.isArray(x['assets']) && x['assets'].every(isEncodedAsset);
    case 'call':
      return isId(x['id']) && isBridgeFn(x['fn'], checks) && Array.isArray(x['args']) && checks[x['fn']](x['args']);
    default:
      return false;
  }
};

export const isFromWorker = (x: unknown): x is FromWorker => {
  if (!isRecord(x)) return false;
  switch (x['type']) {
    case 'stage':
      return isStage(x['name']) && typeof x['elapsedMs'] === 'number';
    case 'ready':
      return typeof x['contract'] === 'string';
    case 'result':
      return isId(x['id']) && typeof x['value'] === 'string';
    case 'error':
      return (x['id'] === undefined || isId(x['id'])) && typeof x['message'] === 'string';
    case 'refused':
      return typeof x['url'] === 'string';
    case 'violation':
      return typeof x['directive'] === 'string' && typeof x['blocked'] === 'string';
    default:
      return false;
  }
};
