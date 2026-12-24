import { describe, expect, it } from 'vitest';
import { MixedInputError, readNiftiFiles, requireCompleteNiftiArchive } from '../../src/shell/nifti-intake';
import { niftiSeries } from '../../src/shell/nifti-series';
import { fileSource } from '../../src/shell/source';
import type { ScanInput } from '../../src/shell/source';
import { importRun } from '../../src/core/run';
import { seriesBundle } from '../../src/core/bundle';

const picked = (relPath: string, contents = relPath): ScanInput => ({ source: fileSource(new File([contents], relPath.split(/[\\/]/).at(-1)!)), relPath });

describe('readNiftiFiles', () => {
  it('pairs sidecars by full relative directory and stem, and safely disambiguates same basenames', async () => {
    const result = await readNiftiFiles([
      picked('one/scan.nii.gz', 'one image'),
      picked('one/scan.json', '{"EchoTime":0.01}'),
      picked('one/scan.bvec', '0'),
      picked('one/scan.bval', '1'),
      picked('two/scan.nii.gz', 'other image'),
      picked('two/scan.json', '{"EchoTime":0.02}'),
    ]);
    expect(result.groups).toMatchObject([
      { nifti: { name: 'scan-2.nii.gz' }, sidecar: { name: 'scan-2.json' }, companions: [] },
      { nifti: { name: 'scan.nii.gz' }, sidecar: { name: 'scan.json' }, companions: [{ name: 'scan.bval' }, { name: 'scan.bvec' }] },
    ]);
    expect(result.groups.map(({ sidecar }) => new TextDecoder().decode(sidecar!.buf))).toEqual(['{"EchoTime":0.02}', '{"EchoTime":0.01}']);
    expect(result.missingSidecars).toEqual([]);
  });

  it.each([false, true])('keeps a companion with its own directory when another stem matches (reversed: %s)', async (reverse) => {
    const json = '{ "EchoTime": 0.080, "SeriesDescription": "Other" }\n';
    const inputs = [picked('one/scan.nii'), picked('one/scan.extra.json', json), picked('two/scan.extra.nii')];
    const { groups, missingSidecars } = await readNiftiFiles(reverse ? inputs.reverse() : inputs);
    expect([...missingSidecars].sort()).toEqual(['scan.extra.nii', 'scan.nii']);
    const rows = await niftiSeries(groups, new AbortController().signal);
    expect(rows).toMatchObject([
      { stem: 'scan.extra', description: 'scan.extra', mr: { echoTime: null }, nifti: { sidecar: null, companions: [] } },
      { stem: 'scan', description: 'scan', mr: { echoTime: null }, nifti: { sidecar: null, companions: [{ name: 'scan.extra.json' }] } },
    ]);
    const [job] = importRun(groups).jobs;
    if (job?.status !== 'converted') throw new Error('expected a converted job');
    const entries = job.results.flatMap((r) => seriesBundle(r, new Date(0)).entries);
    expect(entries.map((entry) => entry.name)).toEqual(['scan.extra/scan.extra.nii', 'scan/scan.nii', 'scan/scan.extra.json']);
    expect(new TextDecoder().decode(entries[2]!.input)).toBe(json);
  });

  it('allows a missing sidecar and reports the image for review', async () => {
    const result = await readNiftiFiles([picked('x.nii')]);
    expect(result.groups).toMatchObject([{ nifti: { name: 'x.nii' }, sidecar: null, companions: [] }]);
    expect(result.missingSidecars).toEqual(['x.nii']);
  });

  it('omits old reports without mistaking another NIfTI sidecar for a report', async () => {
    const result = await readNiftiFiles([
      picked('scan.nii.gz'), picked('scan.json', '{}'), picked('scan.html'), picked('scan.qa.json', '{}'),
      picked('other.nii'), picked('other.qa.nii'), picked('other.qa.json', '{"EchoTime":0.08}'),
    ]);
    expect(result.omittedReports).toEqual(['scan.html', 'scan.qa.json']);
    expect(result.groups).toMatchObject([
      { nifti: { name: 'other.nii' }, sidecar: null, companions: [] },
      { nifti: { name: 'other.qa.nii' }, sidecar: { name: 'other.qa.json' }, companions: [] },
      { nifti: { name: 'scan.nii.gz' }, sidecar: { name: 'scan.json' }, companions: [] },
    ]);
    const job = importRun(result.groups).jobs[0]!;
    if (job.status !== 'converted') throw new Error('Expected imported files');
    const scan = job.results.find((r) => r.stem === 'scan')!;
    const preflight = { kind: 'ready', facts: { kind: 'axial', series: 'scan', protocol: [] }, warnings: [] } as const;
    const bundle = seriesBundle({ ...scan, status: 'done', preflight, report: {
      kind: 'report', stem: 'scan', html: 'new report', documentText: '{}', warnings: [],
    } }, new Date(0));
    const names = bundle.entries.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(['scan/scan.nii.gz', 'scan/scan.json', 'scan/scan.html', 'scan/scan.qa.json']);
  });

  it('rejects mixed DICOM and NIfTI input explicitly', async () => {
    await expect(readNiftiFiles([picked('x.nii'), picked('dcm/001.dcm')])).rejects.toBeInstanceOf(MixedInputError);
    const header = new Uint8Array(132);
    header.set(new TextEncoder().encode('DICM'), 128);
    await expect(readNiftiFiles([picked('x.nii'), picked('dcm/extensionless', String.fromCharCode(...header))])).rejects.toBeInstanceOf(MixedInputError);
    const raw = new Uint8Array(30);
    const view = new DataView(raw.buffer);
    const element = (offset: number, tag: number, vr: string, value: string): void => {
      view.setUint16(offset, 8, true);
      view.setUint16(offset + 2, tag, true);
      raw.set(new TextEncoder().encode(vr), offset + 4);
      view.setUint16(offset + 6, value.length, true);
      raw.set(new TextEncoder().encode(value), offset + 8);
    };
    element(0, 0x0016, 'UI', '1\0');
    element(10, 0x0018, 'UI', '1\0');
    element(20, 0x0060, 'CS', 'CT');
    const rawFile = new File([raw], 'scan.001');
    await expect(readNiftiFiles([picked('scan.nii'), { source: fileSource(rawFile), relPath: 'scan.001' }])).rejects.toBeInstanceOf(MixedInputError);
  });

  it('accepts malformed bytes for the analysis layer to diagnose', async () => {
    const result = await readNiftiFiles([picked('broken.nii', 'not a NIfTI header')]);
    expect(result.groups).toHaveLength(1);
  });

  it('normalizes NIfTI suffix case and Windows separators before pairing and naming', async () => {
    const result = await readNiftiFiles([picked('folder\\scan.NII.GZ'), picked('folder\\scan.JSON', '{"EchoTime":0.01}')]);
    expect(result.groups).toMatchObject([{ nifti: { name: 'scan.nii.gz' }, sidecar: { name: 'scan.json' } }]);
    expect(result.missingSidecars).toEqual([]);
  });

  it('rejects unsafe paths and unpaired files instead of dropping them', async () => {
    await expect(readNiftiFiles([picked('../scan.nii')])).rejects.toThrow(/Unsafe input path/);
    await expect(readNiftiFiles([picked('scan.nii'), picked('unrelated.txt')])).rejects.toThrow(/Unmatched file/);
  });

  it("leaves out a scan generator's ground truth, and says so", async () => {
    const result = await readNiftiFiles([picked('scan.nii'), picked('scan.json', '{}'), picked('ground-truth.json', '{}')]);
    expect(result.groups).toHaveLength(1);
    expect(result.omittedGroundTruths).toEqual(['ground-truth.json']);
  });

  it('rejects a partially expanded NIfTI archive with the skipped entry details', () => {
    expect(() => requireCompleteNiftiArchive([{ relPath: 'echo-2/scan.json', reason: 'encrypted' }])).toThrow(/echo-2\/scan.json \(encrypted\)/);
  });

  it('does not reuse a stem for .nii and .nii.gz groups', async () => {
    const result = await readNiftiFiles([picked('folder/scan.nii'), picked('other/scan.nii.gz')]);
    expect(result.groups.map(({ nifti }) => nifti.name)).toEqual(['scan-2.nii.gz', 'scan.nii']);
  });

  it('does not accept bytes when cancelled during a sequential read', async () => {
    const controller = new AbortController();
    let finish!: (buffer: ArrayBuffer) => void;
    const source = fileSource(new File([], 'x.nii'));
    Object.defineProperty(source, 'bytes', {
      value: () => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }),
    });
    const pending = readNiftiFiles([{ source, relPath: 'x.nii' }], { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    finish(new ArrayBuffer(1));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
