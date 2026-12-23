import { seriesMetadata, type StudySeries } from './types';

// Bound UTF-8 bytes without splitting a character. Leave room for the date and extension.
const truncate = (text: string, bytes: number): string => {
  const { read } = new TextEncoder().encodeInto(text, new Uint8Array(bytes));
  return text.slice(0, read);
};

/** One portable path component. Leave room for suffixes that disambiguate duplicate stems. */
const portableName = (input: string, fallback: string): string => {
  const name = input.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_. ()+-]+/gu, '-')
    .replace(/\.{2,}/g, '.').replace(/^[. -]+/, '');
  const stem = truncate(name, 210).replace(/[. -]+$/, '') || fallback;
  const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(stem);
  return (reserved ? '_' : '') + stem;
};

export const safeStem = (input: string): string => portableName(input, 'output');

/** Use the same collision suffix (or prefix for full-length names) when writing and matching reports. */
export const archiveStem = (raw: string, number = 1): string => {
  const base = safeStem(safeStem(raw));
  if (number === 1) return base;
  const candidate = `${base}-${number}`;
  return safeStem(candidate) === candidate ? candidate : safeStem(`${number}-${base}`);
};

/** A single portable filename, including the extension, even after a user edit. */
export const safeZipName = (input: string, fallback: string): string => {
  const stem = portableName(input.trim().replace(/(?:\.zip)+$/i, ''), fallback);
  return stem.replace(/(?:\.zip)+$/i, '') + '.zip';
};

const component = (value: string | null | undefined): string => {
  const text = value?.trim() ?? '';
  if (/^(?:0+|UNKNOWN|NONE|N\/?A|ANONYMIZED|REMOVED)$/i.test(text)) return '';
  return truncate(text.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_]+/gu, '-'), 84).replace(/^-|-$/g, '');
};

/** Only scanner and study metadata enter the suggestion. Never use patient or source file names. */
/** `prefix` names the project, e.g. `ACR-QA`. */
export const suggestedZipName = (series: readonly StudySeries[], prefix: string): string => {
  const sources = series.map(seriesMetadata);
  const field = (key: 'institutionName' | 'stationName' | 'manufacturerModelName' | 'deviceSerialNumber', mixed: string) => {
    const values = sources.map((s) => component(s.mr?.[key])).filter(Boolean).sort();
    return new Set(values.map((v) => v.toUpperCase())).size > 1 ? mixed : values[0];
  };
  const site = field('institutionName', 'Multiple-sites');
  const scanner = field('stationName', 'Multiple-stations') || field('manufacturerModelName', 'Multiple-models') ||
    field('deviceSerialNumber', 'Multiple-devices');
  const dates = sources.flatMap(({ study }) => study.date ? [study.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')] : []).sort();
  const date = dates[0] === dates.at(-1) ? dates[0] : dates[0] + '_to_' + dates.at(-1);
  return safeZipName([prefix, site, scanner, date].filter(Boolean).join('_'), prefix);
};
