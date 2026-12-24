import { describe, expect, test } from 'vitest';
import { rangeBar } from '../../src/core/range';

describe('rangeBar', () => {
  test('two limits sit a quarter of their span from the ends', () => {
    const bar = rangeBar(167.05, { low: 163, high: 167 })!;
    expect(bar.allowed.from).toBeCloseTo(100 / 6);
    expect(bar.allowed.to).toBeCloseTo(500 / 6);
    expect(bar.recommended).toBeNull();
    expect(bar.mark).toBeGreaterThan(bar.allowed.to);
  });
  test('the recommended band lies inside the limits', () => {
    const { allowed, recommended } = rangeBar(5.7, { low: 4, high: 6, recommended_low: 4.3, recommended_high: 5.7 })!;
    expect(recommended!.from).toBeGreaterThan(allowed.from);
    expect(recommended!.to).toBeLessThan(allowed.to);
  });
  test('an upper limit alone starts at zero', () => {
    const bar = rangeBar(0, { low: null, high: 3 })!;
    expect(bar.allowed).toEqual({ from: 0, to: 75 });
    expect(bar.mark).toBe(0);
  });
  test('a lower limit alone runs to the highest value possible', () => {
    const bar = rangeBar(40, { low: 37, high: null }, 40)!;
    expect(bar.allowed).toEqual({ from: 50, to: 100 });
    expect(bar.mark).toBe(100);
    expect(rangeBar(0, { low: 37, high: null }, 40)!.mark).toBe(0);
  });
  test('without a limit there is no bar', () => expect(rangeBar(1, { low: null, high: null })).toBeNull());
});
