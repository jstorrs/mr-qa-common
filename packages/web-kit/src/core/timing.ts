/** Display only. Echo grouping and protocol comparisons use the original milliseconds. */
export const formatMs = (value: number | null | undefined): string =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(Math.abs(value) < 10 ? 2 : 1);
