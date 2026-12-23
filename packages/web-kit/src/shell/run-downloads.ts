/** Report downloads and ZIP writes for a settled run. */
import { seriesBundle } from '../core/bundle';
import type { ZipEntry } from '../core/bundle';
import type { ExportEntry } from '../core/selection-export';
import type { Result } from '../core/run';
import { saveBlob } from './download';
import type { IntakeArea } from './intake-ui';
import { formatSize } from './ui/format';
import type { OutcomeKind } from './ui/outcome';
import { saveZip } from './zip-sink';
import type { ZipFiles } from './zip-sink';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const errName = (e: unknown): string => (e instanceof DOMException || e instanceof Error ? e.name : '');
export const sizeOf = (entries: readonly ZipEntry[]): number => entries.reduce((n, e) => n + e.input.byteLength, 0);

export const bindRunDownloads = (
  area: Pick<IntakeArea, 'runExclusive' | 'progress' | 'log'>,
  outcome: (text: string, kind?: OutcomeKind) => void,
) => {
  /** Start the write in the click handler so the picker still has user activation. */
  const writeZip = (name: string, bytes: number, files: (signal: AbortSignal) => ZipFiles, saved: () => string): Promise<void> =>
    area
      .runExclusive(`Writing ${name}…`, async (signal) => {
        let written = 0;
        const onBytes = (n: number): void => {
          written += n;
          area.progress.update({ done: Math.min(written, bytes), total: bytes, text: `Writing ${name}: ${formatSize(written)} of ${formatSize(bytes)}` });
        };
        try {
          const result = await saveZip({ name, files, predictedBytes: bytes, signal, onBytes, note: area.log });
          if (result === 'cancelled') return outcome('ZIP cancelled.');
          if (result === 'expired') return outcome('Click the button again to choose where to save.');
          outcome(saved());
        } catch (e) {
          if (signal.aborted || errName(e) === 'AbortError') outcome('ZIP cancelled.');
          else outcome(`ZIP failed: ${message(e)}`, 'error');
        }
      })
      .catch((e: unknown) => outcome(`ZIP failed: ${message(e)}`, 'error'));

  const zipSeries = (r: Result): Promise<void> => {
    const bundle = seriesBundle(r, new Date());
    return writeZip(bundle.name, sizeOf(bundle.entries), () => bundle.entries, () => `Saved ${bundle.name}.`);
  };

  const zipSelection = (name: string, entries: readonly ExportEntry[], bytes: number): Promise<void> => {
    const lastModified = new Date();
    function* files(signal: AbortSignal) {
      for (const { name, size, content } of entries) {
        signal.throwIfAborted();
        const input = typeof content === 'string' || content instanceof ArrayBuffer ? content : content.stream();
        yield { name, size, input, lastModified };
      }
    }
    return writeZip(name, bytes, files, () => `Saved ${name}.`);
  };

  return { download: saveBlob, writeZip, zipSeries, zipSelection };
};
