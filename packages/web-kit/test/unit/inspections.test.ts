import { expect, test, vi } from 'vitest';
import type { Report } from '../../src/core/run';
import { mountInspections } from '../../src/shell/inspections';

const series = (stem: string) => {
  const report: Report = { kind: 'report', stem, html: '', documentText: '', warnings: [] };
  return { report, stem, files: { nifti: { name: `${stem}.nii.gz`, buf: new ArrayBuffer(1) }, sidecar: null, companions: [] } };
};

test('each report is asked for once, and forgotten when it is no longer shown', async () => {
  const ask = vi.fn(async (_nifti: Uint8Array, _sidecar: Uint8Array | null, stem: string) => stem);
  const changed = vi.fn();
  const inspections = mountInspections({ ask, parse: (text) => text.toUpperCase(), changed });
  const [a, b] = [series('a'), series('b')];
  inspections.show([a]);
  expect(inspections.loaded(a.report)).toBeUndefined();
  await vi.waitFor(() => expect(inspections.of(a.report)).toBe('A'));
  inspections.show([a, b]);
  await vi.waitFor(() => expect(inspections.of(b.report)).toBe('B'));
  expect(ask).toHaveBeenCalledTimes(2);
  inspections.show([b]);
  expect(inspections.of(a.report)).toBeNull();
  expect(changed).toHaveBeenCalledTimes(2);
});

test('a refusal is kept as the problem', async () => {
  const inspections = mountInspections({ ask: async () => 'x', parse: () => { throw new Error('no frames'); }, changed: () => {} });
  const a = series('a');
  inspections.show([a]);
  await vi.waitFor(() => expect(inspections.loaded(a.report)).toEqual({ problem: 'no frames' }));
  expect(inspections.of(a.report)).toBeNull();
});

test('an answer that comes after other scans were opened is dropped', async () => {
  let answer = (_: string): void => {};
  const changed = vi.fn();
  const inspections = mountInspections({ ask: () => new Promise<string>((resolve) => { answer = resolve; }), parse: (t) => t, changed });
  const a = series('a');
  inspections.show([a]);
  inspections.show([]);
  answer('late');
  await Promise.resolve();
  expect(inspections.loaded(a.report)).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();
});
