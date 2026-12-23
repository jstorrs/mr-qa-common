import { describe, expect, it } from 'vitest';
import { formatMs } from '../../src/core/timing';
import { formatDate, formatName, formatSize, plural } from '../../src/shell/ui/format';

describe('format', () => {
  it('shows sub-10 ms timing with hundredths and longer timing with tenths', () => {
    expect([2000.00024414062, 1.92, 7, 9.876, 10, 10.06, 80, null, undefined].map(formatMs))
      .toEqual(['2000.0', '1.92', '7.00', '9.88', '10.0', '10.1', '80.0', '—', '—']);
  });
  it('formatName', () => {
    expect(formatName('Doe^Jane')).toBe('Doe, Jane');
    expect(formatName('A^B^C')).toBe('A, B C');
    expect(formatName('Solo')).toBe('Solo');
    expect(formatName('')).toBe('(no name)');
  });
  it('formatDate', () => {
    expect(formatDate('20260101')).toBe('2026-01-01');
    expect(formatDate(null)).toBe('no date');
    expect(formatDate('2026')).toBe('2026');
  });
  it('formatSize', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatSize(200 * 1024 * 1024)).toBe('200 MB');
    expect(formatSize(3 * 1024 ** 3)).toBe('3.0 GB');
  });
  it('plural', () => {
    expect(plural(1, 'file')).toBe('1 file');
    expect(plural(1200, 'file')).toBe('1,200 files');
    expect(plural(2, 'study', 'studies')).toBe('2 studies');
  });
});
