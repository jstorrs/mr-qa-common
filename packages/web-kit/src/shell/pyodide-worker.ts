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
import './classic-worker-probe'; // first: before Pyodide's module body probes the worker type
import { loadPyodide, type PyodideAPI } from 'pyodide';
// Bundled into this worker, rewritten for a classic script (scripts/vite-pyodide.mjs, classicPyodideAsm).
import createPyodideModule from 'pyodide/pyodide.asm.mjs';
import type { PyCallable, PyProxy } from 'pyodide/ffi';
import { decodeBase64, type AssetKind, type EncodedAsset } from '../core/assets';
import { ASSET_BASE, contentType, routeFetch } from '../core/asset-fetch';
import { gunzip } from './gunzip';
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

interface DecodedAsset {
  readonly name: string;
  readonly kind: AssetKind;
}

/**
 * Decode every asset. This is the only holder of the base64 text (tens of megabytes): the boot gets only the names,
 * kinds and bytes, so the strings can be collected once this returns.
 */
const decodeAssets = async (
  encoded: readonly EncodedAsset[],
): Promise<{ assets: DecodedAsset[]; files: Map<string, Uint8Array<ArrayBuffer>> }> => {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const asset of encoded) {
    const raw = decodeBase64(asset.base64);
    files.set(asset.name, asset.gzip ? await gunzip(raw) : raw);
  }
  return { assets: encoded.map(({ name, kind }) => ({ name, kind })), files };
};

/**
 * Serve `files` by name to every fetch in this worker; refuse (and report) anything else. `files` is read on each
 * request, so once the boot empties it every fetch is refused and reported.
 */
const installFetchShim = (files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>): void => {
  self.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const route = routeFetch(url, files);
    const bytes = route.kind === 'asset' ? files.get(route.name) : undefined;
    if (route.kind === 'refused' || bytes === undefined) {
      post({ type: 'refused', url });
      throw new TypeError(`offline page: refusing to fetch ${url}`);
    }
    return new Response(bytes, { status: 200, headers: { 'Content-Type': contentType(route.name) } });
  };
};

/** A distribution name normalized as PEP 503 does (`Lazy_Loader` and `lazy-loader` are one name). */
const normalize = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');

/** Load every package in `names`; throw naming each that did not load (`loadPackage` itself never rejects). */
const loadPackages = async (pyodide: PyodideAPI, names: readonly string[]): Promise<void> => {
  const errors: string[] = [];
  await pyodide.loadPackage([...names], { messageCallback: () => {}, errorCallback: (m) => errors.push(m) });
  // `loadedPackages` keys are distribution names as the wheel spells them (`Pillow`, `lazy_loader`): compare normalized.
  const loaded = new Set(Object.keys(pyodide.loadedPackages).map(normalize));
  const missing = names.filter((name) => !loaded.has(normalize(name)));
  if (missing.length > 0 || errors.length > 0) {
    throw new Error(`Pyodide packages did not load: ${missing.join(', ') || '(none missing)'}. ${errors.join(' ')}`);
  }
};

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

  const { assets, files } = await decoding;
  const take = (name: string): Uint8Array<ArrayBuffer> => {
    const bytes = files.get(name);
    if (!bytes) throw new Error(`${name} is missing from this page`);
    return bytes;
  };
  const lockText = new TextDecoder().decode(take('pyodide-lock.json'));
  installFetchShim(files);
  stage('decode');

  const pyodide = await loadPyodide({
    indexURL: ASSET_BASE,
    packageBaseUrl: ASSET_BASE,
    lockFileContents: lockText,
    createPyodideModule,
    // Before any Python import: matplotlib must never look for a display backend.
    env: { MPLBACKEND: 'Agg', HOME: '/home/pyodide' },
    // `analyze_json(nifti, null, stem)` must see None, not `jsnull`.
    convertNullToNone: true,
  });
  stage('runtime');

  // Every Pyodide package the page carries, by its lock-file name (the vendored set is the closure the project needs).
  const lock = JSON.parse(lockText) as { packages: Record<string, { file_name: string }> };
  const byFile = new Map(Object.entries(lock.packages).map(([name, p]) => [p.file_name, name]));
  const packageNames = assets
    .filter((a) => a.kind === 'pyodide-package')
    .map((a) => {
      const name = byFile.get(a.name);
      if (name === undefined) throw new Error(`${a.name} is not in pyodide-lock.json`);
      return name;
    });
  await loadPackages(pyodide, packageNames);
  stage('packages');

  // Into site-packages, where loadPackage puts the Pyodide packages: the default (the working directory) is importable
  // only while it stays the working directory, and importlib.metadata would find the wheels' versions only there.
  const sitePackages = pyodide.runPython("import sysconfig; sysconfig.get_path('purelib')") as unknown;
  if (typeof sitePackages !== 'string') throw new Error('Pyodide reported no site-packages directory');
  for (const asset of assets) if (asset.kind === 'wheel') pyodide.unpackArchive(take(asset.name), 'whl', { extractDir: sitePackages });
  stage('wheels');

  pyodide.runPython(warmUp);
  const module = pyodide.pyimport(moduleName);
  const contract = (module['contract_json'] as PyCallable)() as unknown;
  if (typeof contract !== 'string') throw new Error(`contract_json returned ${typeof contract}`);
  stage('import');

  files.clear(); // the boot is the only reader; the shim refuses every later fetch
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
