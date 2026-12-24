/** Where a reading and its limits sit on a bar, as percentages. Pure. */
export interface Limits {
  readonly low: number | null;
  readonly high: number | null;
  /** The narrower band the guidance asks for, inside the limits. */
  readonly recommended_low?: number | null;
  readonly recommended_high?: number | null;
}
export interface Span {
  readonly from: number;
  readonly to: number;
}
export interface RangeBar {
  readonly allowed: Span;
  readonly recommended: Span | null;
  /** The reading, kept on the bar when it lies far outside. */
  readonly mark: number;
}

/** The bar for `value`, or null when there is no limit to compare it with. `max` is the highest value possible. */
export const rangeBar = (value: number, limits: Limits, max = Infinity): RangeBar | null => {
  const { low, high } = limits;
  if (low === null && high === null) return null;
  let start: number;
  let end: number;
  if (low !== null && high !== null) {
    const margin = (high - low) * 0.25 || 1;
    [start, end] = [low - margin, high + margin];
  } else if (high !== null) [start, end] = [Math.min(0, high), high > 0 ? high * 4 / 3 : 1];
  else {
    end = Number.isFinite(max) ? max : Math.max(low!, value) + (Math.abs(low!) || 1) * 0.15;
    start = low! - Math.max(end - low!, Math.abs(low!) * 0.05);
  }
  end = Math.min(end, max);
  const at = (x: number): number => Math.max(0, Math.min(100, ((x - start) / (end - start)) * 100));
  const [best, worst] = [limits.recommended_low ?? null, limits.recommended_high ?? null];
  const from = low === null ? 0 : at(low);
  const to = high === null ? 100 : at(high);
  return {
    allowed: { from, to },
    recommended: best === null && worst === null ? null : { from: best === null ? from : at(best), to: worst === null ? to : at(worst) },
    mark: at(value),
  };
};
