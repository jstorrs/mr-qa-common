import { describe, expect, test } from 'vitest';
import { IN_DIR, OUT_DIR, dcm2niixArgv, parseFlags } from '../../src/core/convert-args';

const FLAGS = ['-g', 'i', '-l', 'o', '-b', 'y', '-ba', 'o'];

describe('dcm2niixArgv', () => {
  test('is the flags given, then -o /out, then /in', () => {
    expect(dcm2niixArgv(FLAGS)).toEqual([...FLAGS, '-o', '/out', '/in']);
    expect([OUT_DIR, IN_DIR]).toEqual(['/out', '/in']);
  });

  test('does not change its input', () => {
    const flags = ['-z', 'y'];
    dcm2niixArgv(flags);
    expect(flags).toEqual(['-z', 'y']);
  });
});

describe('parseFlags', () => {
  test('accepts a list of strings as it is', () => {
    expect(parseFlags(FLAGS)).toEqual(FLAGS);
  });

  test.each([[undefined], ['-z y'], [['-z', 1]], [{ 0: '-z' }]])('rejects %j', (bad) => {
    expect(() => parseFlags(bad)).toThrow('dcm2niix_flags is not a list of strings');
  });

  test('rejects -o, which the page sets itself', () => {
    expect(() => parseFlags(['-z', 'y', '-o', '/tmp'])).toThrow('sets -o');
  });
});
