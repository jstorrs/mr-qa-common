/** What Python says of each finished report's images, asked for once and kept while the report is shown. */
import type { Files, Report } from '../core/run';
import type { ImageArgs } from './pyodide-protocol';

export type Loaded<T> = { readonly inspection: T } | { readonly problem: string };

export interface Inspections<T> {
  /** Keep the answers for these reports, ask for those missing, and forget the rest. */
  show(reports: readonly { readonly report: Report; readonly files: Files; readonly stem: string }[]): void;
  /** The answer for a report, or undefined while Python works on it. */
  loaded(report: Report): Loaded<T> | undefined;
  /** The inspection of a report, or null while there is none. */
  of(report: Report): T | null;
}

export interface InspectionsOptions<T> {
  /** Call `inspect_json` once Python is ready. */
  readonly ask: (...image: ImageArgs) => Promise<string>;
  /** Read the text it returned. Throws the reason when the series could not be analyzed. */
  readonly parse: (text: string) => T;
  /** Called after every answer. */
  readonly changed: () => void;
}

export const mountInspections = <T>({ ask, parse, changed }: InspectionsOptions<T>): Inspections<T> => {
  let loads = new Map<Report, Loaded<T> | null>(); // null while Python works on it

  const load = async (report: Report, { nifti, sidecar }: Files, stem: string): Promise<void> => {
    loads.set(report, null);
    let result: Loaded<T>;
    try {
      result = { inspection: parse(await ask(new Uint8Array(nifti.buf), sidecar && new Uint8Array(sidecar.buf), stem)) };
    } catch (e) {
      result = { problem: e instanceof Error ? e.message : String(e) };
    }
    if (!loads.has(report)) return; // other scans were opened meanwhile
    loads.set(report, result);
    changed();
  };
  const loaded = (report: Report): Loaded<T> | undefined => loads.get(report) ?? undefined;

  return {
    loaded,
    of: (report) => {
      const found = loaded(report);
      return found && 'inspection' in found ? found.inspection : null;
    },
    show(reports) {
      loads = new Map(reports.flatMap(({ report }) => (loads.has(report) ? [[report, loads.get(report)!] as const] : [])));
      for (const { report, files, stem } of reports) if (!loads.has(report)) void load(report, files, stem);
    },
  };
};
