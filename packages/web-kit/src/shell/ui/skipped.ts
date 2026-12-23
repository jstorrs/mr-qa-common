/** The lists of skipped, rejected and duplicate files under the tree. */
import type { Instance } from '../../core/types';
import type { RejectedFile, SkippedFile } from '../scan';
import { h } from './h';

export const LIST_CAP = 300;

interface SkipGroup {
  readonly id: string;
  readonly title: string;
  readonly lines: readonly string[];
}

const withDetail = (s: SkippedFile): string => (s.detail ? `${s.relPath} — ${s.detail}` : s.relPath);

export const skipGroups = (
  skipped: readonly SkippedFile[],
  rejected: readonly RejectedFile[],
  duplicates: readonly Instance[],
): SkipGroup[] => {
  const by = (r: SkippedFile['reason']) => skipped.filter((s) => s.reason === r);
  return [
    { id: 'not-dicom', title: 'Not DICOM', lines: by('not-dicom').map(withDetail) },
    { id: 'non-mr-storage', title: 'Other DICOM storage classes', lines: by('non-mr-storage').map((s) => s.relPath) },
    { id: 'missing-sop-class', title: 'Missing SOP Class UID', lines: by('missing-sop-class').map((s) => s.relPath) },
    { id: 'dicomdir', title: 'DICOMDIR (index files)', lines: by('dicomdir').map((s) => s.relPath) },
    { id: 'unreadable', title: 'Unreadable', lines: by('unreadable').map(withDetail) },
    { id: 'nested-zip', title: 'ZIP archives inside ZIP archives (not opened)', lines: by('nested-zip').map((s) => s.relPath) },
    { id: 'encrypted', title: 'Encrypted ZIP entries (not supported)', lines: by('encrypted').map((s) => s.relPath) },
    { id: 'unsupported-method', title: 'ZIP entries with unsupported compression', lines: by('unsupported-method').map(withDetail) },
    { id: 'rejected', title: 'Rejected (DICOM without usable Study/Series UID)', lines: rejected.map((r) => `${r.relPath} — ${r.reason}`) },
    { id: 'duplicates', title: 'Duplicates (same SOP Instance UID, first one kept)', lines: duplicates.map((d) => d.relPath) },
  ];
};

export const buildSkipped = (
  skipped: readonly SkippedFile[],
  rejected: readonly RejectedFile[],
  duplicates: readonly Instance[],
): HTMLElement | null => {
  const groups = skipGroups(skipped, rejected, duplicates).filter((g) => g.lines.length > 0);
  if (groups.length === 0) return null;
  const total = groups.reduce((n, g) => n + g.lines.length, 0);
  return h(
    'details',
    { class: 'skipped', attrs: { id: 'skipped' }, data: { count: total } },
    h('summary', {}, `Skipped files (${total.toLocaleString('en-US')})`),
    ...groups.map((g) =>
      h(
        'details',
        { class: 'skip-group', data: { group: g.id, count: g.lines.length } },
        h('summary', {}, `${g.title} (${g.lines.length.toLocaleString('en-US')})`),
        h(
          'ul',
          {},
          ...g.lines.slice(0, LIST_CAP).map((l) => h('li', {}, l)),
          g.lines.length > LIST_CAP ? h('li', { class: 'more' }, `+${(g.lines.length - LIST_CAP).toLocaleString('en-US')} more`) : null,
        ),
      ),
    ),
  );
};
