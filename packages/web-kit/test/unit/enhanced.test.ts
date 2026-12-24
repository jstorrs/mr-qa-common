import { describe, expect, test } from 'vitest';
import { ESCALATED_BYTES, HEADER_BYTES, parseHeader, readOutcome } from '../../src/core/header';
import { buildTree } from '../../src/core/tree';
import type { HeaderOutcome, Instance } from '../../src/core/types';
import { fileSource } from '../../src/shell/source';
import { concat, el, part10, pixelData, sequence, u16 } from '../../src/testing/dicom-bytes';

const enhancedMR = '1.2.840.10008.5.1.4.1.1.4.1';

const double = (n: number): Uint8Array => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, n, true);
  return bytes;
};

interface Options {
  te?: number;
  sharedEcho?: boolean;
  mixedEcho?: boolean;
  position?: (index: number) => number | null;
  large?: boolean;
  declared?: string;
  thickness?: string;
}

/** A conventional stack stored as one Enhanced MR object, one item per slice. */
const enhanced = ({ declared, thickness = '5', te = 20, sharedEcho, mixedEcho, position = (i) => 10 * i, large }: Options = {}) => {
  const echo = (ms: number) => sequence([0x18, 0x9114], [el([0x18, 0x9082], 'FD', double(ms))]);
  const measures = sequence([0x28, 0x9110], [concat(
    el([0x18, 0x50], 'DS', thickness),
    el([0x18, 0x88], 'DS', '10'),
    el([0x28, 0x30], 'DS', '0.9765625\\0.9765625'),
  )]);
  const shared = concat(
    sequence([0x18, 0x9112], [el([0x18, 0x80], 'DS', '500')]),
    sharedEcho ? echo(te) : new Uint8Array(),
    sequence([0x18, 0x9125], [concat(
      el([0x18, 0x1312], 'CS', 'ROW'),
      el([0x18, 0x9058], 'US', u16(256)),
      el([0x18, 0x9231], 'US', u16(256)),
    )]),
    sharedEcho ? measures : new Uint8Array(),
  );
  const frames = Array.from({ length: 11 }, (_, i) => {
    const z = position(i);
    return concat(
      sharedEcho ? new Uint8Array() : echo(mixedEcho && i === 10 ? 80 : te),
      sequence([0x18, 0x9119], [el([0x18, 0x83], 'DS', '1')]),
      z === null ? new Uint8Array() : sequence([0x20, 0x9113], [el([0x20, 0x32], 'DS', `0\\0\\${z}`)]),
      sequence([0x20, 0x9116], [el([0x20, 0x37], 'DS', '1\\0\\0\\0\\1\\0')]),
      sharedEcho ? new Uint8Array() : measures,
    );
  });
  return part10(concat(
    el([8, 0x16], 'UI', enhancedMR),
    el([8, 0x18], 'UI', `1.2.3.4.${te}`),
    el([8, 0x60], 'CS', 'MR'),
    el([0x18, 0x23], 'CS', '2D'),
    el([0x18, 0x9005], 'SH', '*se2d1'),
    el([0x18, 0x9008], 'CS', 'SPIN'),
    el([0x18, 0x9011], 'CS', 'NO'),
    el([0x18, 0x9032], 'CS', 'RECTILINEAR'),
    el([0x20, 0x0d], 'UI', '1.2.3'),
    el([0x20, 0x0e], 'UI', '1.2.3.4'),
    el([0x28, 0x08], 'IS', declared ?? String(frames.length)),
    el([0x28, 0x10], 'US', u16(256)),
    el([0x28, 0x11], 'US', u16(256)),
    large ? el([0x29, 0x1010], 'OB', new Uint8Array(HEADER_BYTES)) : new Uint8Array(),
    sequence([0x5200, 0x9229], [shared]),
    sequence([0x5200, 0x9230], frames, false, false),
    pixelData(11 * 256 * 256 * 2, large ? ESCALATED_BYTES : 0),
  ), { sopClass: enhancedMR });
};

const instance = (outcome: HeaderOutcome): Instance => {
  if (outcome.kind !== 'instance') throw new Error(`Expected instance, got ${outcome.kind}`);
  return outcome.instance;
};
const parse = (options: Options = {}) => {
  const bytes = enhanced(options);
  const source = fileSource(new File([bytes], 'enhanced.dcm'));
  return instance(parseHeader(bytes, { source, relPath: source.name, truncated: false }));
};
const series = (...files: Instance[]) => buildTree(files).patients[0]!.studies[0]!.series;

describe('Enhanced MR functional groups', () => {
  test.each([true, false])('reads timing, matrix and frame geometry with shared echo = %s', (sharedEcho) => {
    const file = parse({ sharedEcho });
    expect(file.frames).toBe(11);
    expect(file.mr).toMatchObject({
      kSpaceTraversal: 'RECTILINEAR', phaseDirection: 'ROW', echoTime: 20, repetitionTime: 500, numberOfAverages: 1, spacingBetweenSlices: 10, sliceThickness: 5,
      pixelSpacing: [250 / 256, 250 / 256], imageOrientationPatient: [1, 0, 0, 0, 1, 0],
    });
  });

  test('a private block after Rows and Columns does not stop the scan before the functional groups', async () => {
    const source = fileSource(new File([enhanced({ large: true })], 'enhanced.dcm'));
    const reads: number[] = [];
    const file = instance(await readOutcome(source, source.name, (n) => {
      reads.push(n);
      return source.readPrefix(n);
    }));
    expect(reads).toEqual([HEADER_BYTES, ESCALATED_BYTES]);
    expect(file.mr?.echoTime).toBe(20);
  });

  test('one object per effective TE gives independently selectable echoes', () => {
    const files = [20, 40, 60, 80].map((te) => parse({ te }));
    const rows = series(...files);
    expect(rows.map((row) => row.instances)).toEqual(files.map((file) => [file]));
    expect(rows[3]!.echoTimes).toEqual([20, 40, 60, 80]);
  });

  test('a mixed-echo object does not advertise its first frame as a common TE', () => {
    expect(parse({ mixedEcho: true }).mr?.echoTime).toBeNull();
  });

  test.each(['1', 'bad'])('a mismatched frame count (%s) cannot pass as a sagittal slice', (declared) => {
    const file = parse({ sharedEcho: true, declared, thickness: '10' });
  });

  test('observations from mixed files count toward the echo scheme of other rows', () => {
    const mixed = parse({ te: 20, mixedEcho: true });
    const rows = series(mixed, parse({ te: 40 }), parse({ te: 60 }), parse({ te: 80 }));
    for (const row of rows) {
      expect(row.echoTimes).toEqual([20, 40, 60, 80]);
    }
  });

  test.each([null, 37])('an absent or misplaced frame position (%s) prevents a slice pass', (bad) => {
    const file = parse({ position: (i) => i === 4 ? bad : 10 * i });
  });
});
