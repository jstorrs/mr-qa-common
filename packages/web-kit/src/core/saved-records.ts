/** Match a published record to the file it was exported as. */
import { archiveStem } from './export-name';

/** Whether an exported file `stem` can hold the scan `name`, allowing for the export's collision numbers. */
export const isStemOf = (stem: string, name: string): boolean => {
  if (stem === archiveStem(name)) return true;
  const numbers = [/-(\d+)$/.exec(stem)?.[1], /^(\d+)-/.exec(stem)?.[1]].map(Number);
  return numbers.some((n) => Number.isSafeInteger(n) && n >= 2 && archiveStem(name, n) === stem);
};
