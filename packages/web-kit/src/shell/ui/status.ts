/** The marks that say how a reading did, each a shape of its own, and the bar that shows it against its limits. */
import { rangeBar, type Limits, type Span } from '../../core/range';
import { h } from './h';
import { svg } from './svg';

export type Status = 'pass' | 'marginal' | 'fail' | 'none';

const PATHS = {
  pass: 'M3 8.5l3.2 3.2L13 4.8',
  marginal: 'M8 3v6.2M8 12.2v.6',
  fail: 'M4 4l8 8M12 4l-8 8',
  none: 'M4 8h8',
  folder: 'M2 4.5h4l1.5 1.7H14v6.8H2z',
  file: 'M4 2h5l3 3v9H4zM9 2v3h3',
} as const;

export const icon = (name: keyof typeof PATHS, size = 16, weight = 2.4): SVGElement =>
  svg('svg', { 'aria-hidden': 'true', width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': weight, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    svg('path', { d: PATHS[name] }));

/** A status as its mark and its word. `quiet` keeps the word for screen readers only. */
export const statusMark = (status: Status, word: string, { quiet = false }: { readonly quiet?: boolean } = {}): HTMLElement =>
  h('span', { class: 'status', data: { status } }, h('span', quiet ? { class: 'sr-only' } : {}, word), icon(status));

/** The bar for a reading, or null when nothing limits it. `label` says the same in words. */
export const rangeMark = (value: number, limits: Limits, status: Status, label: string, max?: number): HTMLElement | null => {
  const bar = rangeBar(value, limits, max);
  if (!bar) return null;
  const part = (name: string, { from, to }: Span): HTMLElement => {
    const el = h('span', { class: name });
    el.style.left = `${from}%`;
    el.style.width = `${to - from}%`;
    return el;
  };
  const mark = h('span', { class: 'mark' });
  mark.style.left = `${bar.mark}%`;
  return h('div', { class: 'range', data: { status }, attrs: { role: 'img', 'aria-label': label } },
    part(bar.recommended ? 'zone' : 'best', bar.allowed), bar.recommended && part('best', bar.recommended), mark);
};
