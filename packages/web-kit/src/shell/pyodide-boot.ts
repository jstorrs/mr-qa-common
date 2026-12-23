/// <reference lib="webworker" />
/**
 * Starts Pyodide inside a classic worker from the assets a page embeds. `serveBridge` (pyodide-worker.ts) builds on it for
 * the QA pages. acr-mr-qa's scan generator calls it directly. See the projects' web/README.md, "Boot path".
 */
import './classic-worker-probe'; // first: before Pyodide's module body probes the worker type
import { loadPyodide, type PyodideAPI } from 'pyodide';
// Bundled into this worker, rewritten for a classic script (scripts/vite-pyodide.mjs, classicPyodideAsm).
import createPyodideModule from 'pyodide/pyodide.asm.mjs';
import { decodeBase64, type AssetKind, type EncodedAsset } from '../core/assets';
import { ASSET_BASE, contentType, routeFetch } from '../core/asset-fetch';
import { gunzip } from './gunzip';

declare const self: DedicatedWorkerGlobalScope;

export interface DecodedAsset {
  readonly name: string;
  readonly kind: AssetKind;
}

/**
 * Decode every asset. This is the only holder of the base64 text (tens of megabytes): the boot gets only the names,
 * kinds and bytes, so the strings can be collected once this returns.
 */
export const decodeAssets = async (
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
const installFetchShim = (files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, onRefused: (url: string) => void): void => {
  self.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const route = routeFetch(url, files);
    const bytes = route.kind === 'asset' ? files.get(route.name) : undefined;
    if (route.kind === 'refused' || bytes === undefined) {
      onRefused(url);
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

export interface BootReports {
  /** A stage of the boot ended. */
  readonly onStage: (name: 'decode' | 'runtime' | 'packages' | 'wheels') => void;
  /** The fetch shim refused a request, during the boot or after it. */
  readonly onRefused: (url: string) => void;
}

export interface Booted {
  readonly pyodide: PyodideAPI;
  /** Drop the embedded files once the imports are done: the shim refuses every later fetch. */
  readonly releaseAssets: () => void;
}

/**
 * Take the decoded assets (pass `decodeAssets(...)` itself, so nothing else holds the base64), serve them to Pyodide through the fetch shim, start it, load its packages from the vendored lock
 * and unpack the wheels into site-packages (no resolver: scripts/web_vendor.py checked their requirements).
 */
export const bootPyodide = async (decoding: ReturnType<typeof decodeAssets>, { onStage: stage, onRefused }: BootReports): Promise<Booted> => {
  const { assets, files } = await decoding;
  const take = (name: string): Uint8Array<ArrayBuffer> => {
    const bytes = files.get(name);
    if (!bytes) throw new Error(`${name} is missing from this page`);
    return bytes;
  };
  const lockText = new TextDecoder().decode(take('pyodide-lock.json'));
  installFetchShim(files, onRefused);
  stage('decode');

  const pyodide = await loadPyodide({
    indexURL: ASSET_BASE,
    packageBaseUrl: ASSET_BASE,
    lockFileContents: lockText,
    createPyodideModule,
    // Before any Python import: matplotlib must never look for a display backend.
    env: { MPLBACKEND: 'Agg', HOME: '/home/pyodide' },
    // A bridge call's `null` argument must reach Python as None, not `jsnull`.
    convertNullToNone: true,
  });
  stage('runtime');

  // Every Pyodide package the page carries, by its lock-file name (the vendored set is the closure it needs).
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

  return { pyodide, releaseAssets: () => files.clear() };
};
