import type { OutputFile } from '../core/dcm2niix';
import { GROUND_TRUTH } from '../core/generator';
import { HEADER_BYTES } from '../core/header';
import { byName, type Files } from '../core/run';
import { sniffDicom } from '../core/sniff';
import type { SkippedFile } from './scan';
import type { ScanInput } from './source';

export interface NiftiReadResult {
  readonly groups: readonly Files[];
  readonly missingSidecars: readonly string[];
  readonly omittedReports: readonly string[];
  /** The settings files a scan generator put beside its images. */
  readonly omittedGroundTruths: readonly string[];
}

export class MixedInputError extends Error {
  constructor() {
    super('This selection contains both DICOM and NIfTI files. Open one input type at a time.');
    this.name = 'MixedInputError';
  }
}

/** ZIP expansion must be complete for direct import, or a missing echo or sidecar could go unnoticed. */
export const requireCompleteNiftiArchive = (skipped: readonly SkippedFile[]): void => {
  if (skipped.length === 0) return;
  const details = skipped.map((item) => `${item.relPath} (${item.reason}${item.detail ? `: ${item.detail}` : ''})`).join('; ');
  throw new Error(`Could not import the complete NIfTI archive. These entries were skipped: ${details}`);
};

const suffix = (name: string): string | undefined =>
  name.toLowerCase().endsWith('.nii.gz') ? '.nii.gz' : name.toLowerCase().endsWith('.nii') ? '.nii' : undefined;

const safePath = (path: string): string | null => {
  const normalized = path.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null;
  const parts = normalized.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) return null;
  return parts.join('/');
};

const splitPath = (path: string): { dir: string; base: string } => {
  const slash = path.lastIndexOf('/');
  return { dir: path.slice(0, slash + 1), base: path.slice(slash + 1) };
};

const safeName = (name: string): string => {
  const cleaned = name.replace(/[\u0000-\u001f\u007f\\/]+/g, '_').trim().replace(/\.{2,}/g, '.').replace(/^[.\s]+/, '').trim();
  return cleaned || 'output';
};

interface Group {
  readonly key: string;
  readonly stem: string;
  readonly nifti: ScanInput;
  readonly attached: ScanInput[];
}

/** Read selected NIfTI files and companions sequentially, keeping only safe, collision-free basenames. */
export const readNiftiFiles = async (
  picked: readonly ScanInput[],
  options: { readonly signal?: AbortSignal } = {},
): Promise<NiftiReadResult> => {
  const { signal } = options;
  const entries = picked.map((item) => {
    const path = safePath(item.relPath);
    if (path === null) throw new Error(`Unsafe input path: ${item.relPath}`);
    return { item, path, ...splitPath(path) };
  });
  const seenPaths = new Set<string>();
  for (const entry of entries) {
    if (seenPaths.has(entry.path)) throw new Error(`Duplicate input path: ${entry.path}`);
    seenPaths.add(entry.path);
  }
  const niftis = entries.filter((entry) => suffix(entry.base) !== undefined);
  if (niftis.length === 0) return { groups: [], missingSidecars: [], omittedReports: [], omittedGroundTruths: [] };
  for (const entry of entries) {
    if (suffix(entry.base) !== undefined) continue;
    if (/\.(?:dcm|dicom)$/i.test(entry.base) || sniffDicom(await entry.item.source.readPrefix(HEADER_BYTES)) !== 'not-dicom') {
      throw new MixedInputError();
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  }

  const groups: Group[] = niftis.map((entry) => {
    const ext = suffix(entry.base)!;
    return { key: entry.path, stem: entry.base.slice(0, -ext.length), nifti: entry.item, attached: [] };
  });
  const byDir = new Map<string, Group[]>();
  for (const group of groups) {
    const { dir } = splitPath(group.key);
    byDir.set(dir, [...(byDir.get(dir) ?? []), group]);
  }
  const omittedReports: string[] = [];
  for (const entry of entries) {
    if (suffix(entry.base) !== undefined) continue;
    const candidates = (byDir.get(entry.dir) ?? [])
      .filter((group) => entry.base.startsWith(`${group.stem}.`))
      .sort((a, b) => b.stem.length - a.stem.length);
    const owner = candidates[0];
    if (!owner) continue;
    // Previous QA output is not an input companion: new reports would otherwise duplicate these ZIP paths.
    const tail = entry.base.slice(owner.stem.length).toLowerCase();
    if (tail === '.html' || tail === '.qa.json') omittedReports.push(entry.item.relPath);
    else owner.attached.push(entry.item);
  }

  // Any other item could be extensionless DICOM or a file that would otherwise be silently dropped.
  const omittedGroundTruths = entries.filter(({ base }) => base === GROUND_TRUTH).map(({ item }) => item.relPath);
  const paired = new Set([...omittedReports, ...omittedGroundTruths, ...groups.flatMap((group) => [group.nifti.relPath, ...group.attached.map((item) => item.relPath)])]);
  const unmatched = entries.filter(({ item }) => !paired.has(item.relPath));
  if (unmatched.length > 0) throw new Error(`Unmatched file alongside NIfTI input: ${unmatched[0]!.path}`);

  // Rename each group together. Once directories are gone, another image's longer stem
  // could match a companion, so keep the ownership established above.
  const used = new Set<string>();
  const usedStems = new Set<string>();
  const outputs: Files[] = [];
  const missingSidecars: string[] = [];
  for (const group of groups) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const ext = suffix(splitPath(group.key).base)!;
    const originalStem = group.stem;
    let outputStem = safeName(originalStem);
    let n = 2;
    while (usedStems.has(outputStem) || [`${outputStem}${ext}`, ...group.attached.map((item) => `${outputStem}${splitPath(safePath(item.relPath)!).base.slice(originalStem.length)}`)].some((name) => used.has(name))) {
      outputStem = `${safeName(originalStem)}-${n++}`;
    }
    usedStems.add(outputStem);
    const read = async (item: ScanInput): Promise<OutputFile> => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const base = splitPath(safePath(item.relPath)!).base;
      const tail = base.slice(originalStem.length);
      const normalizedTail = tail.replace(/\.(nii\.gz|nii|json|bval|bvec)$/i, (_match, extPart: string) => `.${extPart.toLowerCase()}`);
      const name = `${outputStem}${normalizedTail}`;
      if (used.has(name)) throw new Error(`Input files produce the same output name: ${name}`);
      const buf = await item.source.bytes();
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      used.add(name);
      return { name, buf };
    };
    const nifti = await read(group.nifti);
    let sidecar: OutputFile | null = null;
    const companions: OutputFile[] = [];
    for (const item of group.attached) {
      const file = await read(item);
      if (file.name === `${outputStem}.json`) sidecar = file;
      else companions.push(file);
    }
    if (!sidecar) missingSidecars.push(nifti.name);
    outputs.push({ nifti, sidecar, companions: companions.sort(byName) });
  }
  outputs.sort((a, b) => byName(a.nifti, b.nifti));
  return { groups: outputs, missingSidecars, omittedReports, omittedGroundTruths };
};
