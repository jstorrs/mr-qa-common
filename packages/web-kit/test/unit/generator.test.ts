import { describe, expect, test } from 'vitest';
import { presetsOf, pythonMessage, readGroundTruth, splitPixels, toRgba, type Preset } from '../../src/core/generator';

const defaults = { phantom: 'large', snr: 200, ghost: 0, air: 'none', depth: 4, series: ['t1'], seed: 0 };
type Settings = typeof defaults;
const list: Preset[] = [
  { key: 'correct', label: 'Correct', note: '', settings: {} },
  { key: 'ghosting', label: 'Ghosting', note: '', settings: { ghost: 5 } },
];
const presets = presetsOf<Settings>({ defaults, presets: list }, ['phantom', 'series', 'seed'], (s) => (s.air === 'none' ? { ...s, depth: defaults.depth } : s));

test('a preset replaces the faults and keeps what it is told to', () => {
  const ghosting = presets.apply(list[1]!, { ...defaults, phantom: 'medium', seed: 4, snr: 10, series: ['t2'] });
  expect(ghosting).toEqual({ ...defaults, phantom: 'medium', seed: 4, series: ['t2'], ghost: 5 });
  expect(presets.matching(ghosting)?.key).toBe('ghosting');
  expect(presets.matching({ ...ghosting, ghost: 6 })).toBeUndefined();
});

test('settings that make no difference do not make a preset custom', () => {
  expect(presets.matching({ ...defaults, depth: 9 })?.key).toBe('correct');
  expect(presets.matching({ ...defaults, depth: 9, air: 'top' })).toBeUndefined();
});

describe('readGroundTruth', () => {
  const file = (settings: unknown, rest = {}) => JSON.stringify({ generator: 'gen', settings, ...rest });
  const read = (text: string) => readGroundTruth(text, 'gen', defaults);
  test('fills absent settings and hands over the rest of the file', () => {
    const { settings, raw } = read(file({ ghost: 2 }, { study_date: '20261224' }));
    expect(settings).toEqual({ ...defaults, ghost: 2 });
    expect(raw['study_date']).toBe('20261224');
  });
  test.each([
    ['{', 'not JSON'],
    ['{}', 'not a ground-truth.json'],
    [file({}, { generator: 'another' }), 'not a ground-truth.json'],
    [file({ ghosts: 1 }), 'does not know: ghosts'],
    [file({ snr: 'high' }), 'snr is not a number'],
  ])('refuses %s', (text, message) => expect(() => read(text)).toThrow(message));
});

test('only the message of a Python traceback is shown', () => {
  const traceback = 'Traceback (most recent call last):\n  File "x.py", line 1\npackage.module.SettingsError: snr must be from 5 to 10000, got 1\n';
  expect(pythonMessage(traceback)).toBe('snr must be from 5 to 10000, got 1');
  expect(pythonMessage('out of memory')).toBe('out of memory');
});

test('pixels are windowed', () => {
  const grey = [...toRgba(new Uint16Array([0, 20, 100, 4095]), { low: 0, high: 100 })].filter((_, i) => i % 4 === 0);
  expect(grey).toEqual([0, 51, 255, 255]);
});

test('pixels are split by series and image, and must be as many as described', () => {
  const series = [{ shape: [1, 1, 2] as const }, { shape: [2, 1, 1] as const }];
  const stacks = splitPixels(series, new Uint16Array([1, 2, 3, 4]).buffer);
  expect(stacks.map((s) => s.map((p) => [...p]))).toEqual([[[1, 2]], [[3], [4]]]);
  expect(() => splitPixels(series, new Uint16Array(5).buffer)).toThrow('10 bytes');
  expect(() => splitPixels(series, new Uint16Array(3).buffer)).toThrow('6 bytes');
});
