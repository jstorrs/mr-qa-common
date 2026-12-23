import { seriesMetadata, type MrHeader, type StudySeries, type NiftiSeries } from './types';

export const normalized = (s: string | null | undefined): string => s?.trim().toUpperCase() ?? '';
const serial = (m?: MrHeader): string => {
  const id = normalized(m?.deviceSerialNumber);
  return /^(?:0+|UNKNOWN|NONE|N\/?A|ANONYMIZED|REMOVED)$/.test(id) ? '' : id;
};
const site = (m?: MrHeader) =>
  [m?.institutionName, m?.institutionAddress, m?.institutionalDepartmentName].map(normalized);

export const contextOf = ({ study, mr }: {study: NiftiSeries['study']; mr?: MrHeader}) => [
  study.date, ...site(mr), normalized(mr?.manufacturer), normalized(mr?.manufacturerModelName),
  mr?.magneticFieldStrength, normalized(mr?.stationName), serial(mr),
];

export const studiesOf = <S extends StudySeries>(series: readonly S[]): S[][] => {
  const groups = new Map<string, S[]>();
  for (const s of series) {
    const { study, mr } = seriesMetadata(s);
    const key = JSON.stringify([...contextOf(seriesMetadata(s)), serial(mr) ? null : study.uid]);
    const group = groups.get(key);
    if (group) group.push(s);
    else groups.set(key, [s]);
  }
  return [...groups.values()].map((rows) => rows.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity)))
    .sort((a, b) => (seriesMetadata(a[0]!).study.date ?? '~').localeCompare(seriesMetadata(b[0]!).study.date ?? '~'));
};

export type Boundary = { kind: 'ready' } | { kind: 'blocked' | 'confirm'; message: string };

/** Whether a selection comes from one scanner and date, for a project that combines its series. */
export const boundary = (series: readonly StudySeries[]): Boundary => {
  if (series.length < 2) return { kind: 'ready' };
  const sources = series.map((s) => seriesMetadata(s));
  const devices = sources.map((i) => i.mr);
  const different = (field: (m?: MrHeader) => string) => new Set(devices.map(field).filter(Boolean)).size > 1;
  if (different(serial) || different((m) => normalized(m?.manufacturer)) ||
      different((m) => normalized(m?.manufacturerModelName)) || different((m) => String(m?.magneticFieldStrength ?? ''))) {
    return { kind: 'blocked', message: 'Scanner details conflict. Select series from one device.' };
  }
  const reasons: string[] = [];
  if (devices.some((m) => !serial(m))) reasons.push('Scanner serial number missing or uncertain.');
  if (different((m) => normalized(m?.stationName)) || new Set(devices.map((m) => JSON.stringify(site(m)))).size > 1)
    reasons.push('Station or site details differ.');
  const dates = new Set(sources.map((i) => i.study.date));
  if (dates.size > 1 || dates.has(null)) reasons.push('Study dates differ or are missing.');
  return reasons.length ? { kind: 'confirm', message: reasons.join(' ') } : { kind: 'ready' };
};

export const plane = (v?: readonly number[] | null): string => {
  if (v?.length !== 6) return '—';
  const [a, b, c, d, e, f] = v as [number, number, number, number, number, number];
  const normal = [b*f-c*e, c*d-a*f, a*e-b*d].map(Math.abs);
  if (Math.abs(Math.hypot(...normal) - 1) > 0.01) return '—';
  const axis = normal.findIndex((n) => n >= 0.99);
  return ['Sagittal', 'Coronal', 'Axial'][axis] ?? 'Oblique';
};
