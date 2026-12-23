import { acquisitionAxis, dimension } from './acquisition-matrix';
import type { OutputFile } from './dcm2niix';
import type { MrHeader, SeriesNode } from './types';

const observations = ({ instances }: SeriesNode) => {
  if (!instances.length || instances.some((i) => !i.mr || i.frameHeaders === null ||
      (i.frames > 1 && i.frameHeaders?.length !== i.frames))) return null;
  // Each instance header already contains only values common to its frames.
  const common = <T>(read: (m: MrHeader) => T) => {
    const value = read(instances[0]!.mr!);
    return instances.every((i) => read(i.mr!) === value) ? value : null;
  };
  const rows = common((m) => m.rows), columns = common((m) => m.columns);
  const phase = common((m) => m.phaseDirection);
  // COL means phase runs along columns, so its length is the number of rows.
  const oriented = phase === 'COL' || phase === 'ROW' || rows === columns;
  return {
    cartesian: instances.every(({ mr }) => !mr?.kSpaceTraversal || mr.kSpaceTraversal === 'RECTILINEAR'),
    averages: common((m) => m.numberOfAverages),
    // Enhanced encoding-step counts alone do not establish the nominal grid.
    frequency: common((m) => acquisitionAxis(m.acquisitionMatrix, 'frequency')),
    phase: common((m) => acquisitionAxis(m.acquisitionMatrix, 'phase')),
    reconFE: oriented ? (phase === 'ROW' ? rows : columns) : null,
    reconPE: oriented ? (phase === 'ROW' ? columns : rows) : null,
  };
};

/** Fill only absent fields on paired, freshly converted sidecars. Never reserialize native values. */
export const enrichSidecars = (series: SeriesNode, files: readonly OutputFile[]): readonly OutputFile[] => {
  const facts = observations(series);
  if (!facts) return files;
  const names = new Set(files.map((f) => f.name));
  return files.map((file) => {
    if (!file.name.endsWith('.json')) return file;
    const stem = file.name.slice(0, -5);
    if (!names.has(stem + '.nii.gz') && !names.has(stem + '.nii')) return file;
    let text: string;
    let data: unknown;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file.buf);
      data = JSON.parse(text);
    } catch {
      return file;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return file;
    const native = data as Record<string, unknown>;
    const extra: Record<string, number> = {};
    const add = (key: string, value: unknown) => {
      if (!Object.hasOwn(native, key) && dimension(value)) extra[key] = value;
    };
    const imageType = native['ImageType'];
    const types = Array.isArray(imageType) ? imageType : typeof imageType === 'string' ? imageType.split('\\') : [];
    const reformatted = types.some((type) => ['MPR', 'MIP', 'MIN_IP', 'MAX_IP', 'REFORMATTED'].includes(type));
    if (facts.cartesian && !reformatted) {
      add('AcquisitionMatrixFE', facts.frequency ?? native['BaseResolution']);
      add('AcquisitionMatrixPE', facts.phase);
      // Mosaic rows/columns describe a tiled image. A conflicting converter
      // dimension can likewise indicate that this output has different geometry.
      if (!types.includes('MOSAIC') && (!dimension(native['ReconMatrixPE']) || native['ReconMatrixPE'] === facts.reconPE) &&
          (!dimension(native['ReconMatrixFE']) || native['ReconMatrixFE'] === facts.reconFE)) {
        add('ReconMatrixFE', facts.reconFE);
        add('ReconMatrixPE', facts.reconPE);
      }
    }
    if (!Object.hasOwn(native, 'NumberOfAverages') && facts.averages !== null &&
        Number.isFinite(facts.averages) && facts.averages > 0) extra['NumberOfAverages'] = facts.averages;
    const fields = Object.entries(extra).map(([key, value]) => `\t"${key}": ${value}`);
    if (!fields.length) return file;
    const open = text.indexOf('{') + 1;
    const comma = Object.keys(native).length ? ',' : '';
    const updated = text.slice(0, open) + '\n' + fields.join(',\n') + comma + text.slice(open);
    return { ...file, buf: new TextEncoder().encode(updated).buffer };
  });
};
