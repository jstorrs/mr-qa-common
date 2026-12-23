/**
 * The layout of one series' ZIP. `src/shell/run-downloads.ts` streams it through `saveZip`.
 *
 * A result's folder is the launcher's series directory without `.qa.nc`: `<stem>/` with the NIfTI, its sidecar and
 * companions under their current names and, once done, `<stem>.html` and `<stem>.qa.json`.
 *
 * Every entry is stamped with the one `at` the caller passes (the moment of the click), so a layout depends on its
 * input only. Text is UTF-8, as a single-file download of the same string is.
 */
import type { OutputFile } from './dcm2niix';
import type { Result } from './run';

export interface ZipEntry {
  readonly name: string;
  readonly input: ArrayBuffer | Uint8Array<ArrayBuffer>;
  readonly lastModified: Date;
}
export interface Bundle {
  readonly name: string;
  readonly entries: readonly ZipEntry[];
}

export const utf8 = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);

/** `r`'s files under `folder/`, in the order its row offers them. */
export const folderEntries = (r: Result, folder: string, at: Date): ZipEntry[] => {
  const file = (f: OutputFile): ZipEntry => ({ name: `${folder}/${f.name}`, input: f.buf, lastModified: at });
  const text = (name: string, s: string): ZipEntry => ({ name: `${folder}/${name}`, input: utf8(s), lastModified: at });
  return [
    file(r.files.nifti),
    ...(r.files.sidecar ? [file(r.files.sidecar)] : []),
    ...r.files.companions.map(file),
    ...(r.status === 'done' ? [text(`${r.stem}.html`, r.report.html), text(`${r.stem}.qa.json`, r.report.documentText)] : []),
  ];
};

/** One result as `<stem>.zip`, its folder `<stem>/`. */
export const seriesBundle = (r: Result, at: Date): Bundle => ({ name: `${r.stem}.zip`, entries: folderEntries(r, r.stem, at) });
