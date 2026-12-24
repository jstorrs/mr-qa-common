/** Every slice of a stack as a thumbnail that selects it. */
import type { DisplayWindow } from '../../core/generator';
import { drawSlice, type Slice } from './image-panel';
import { h } from './h';

export interface SliceStrip {
  readonly element: HTMLElement;
  /** Draw the thumbnails and mark one as selected. The buttons are kept while the count is, so keyboard focus is too. */
  show(slices: readonly Slice[], window: DisplayWindow, selected: number): void;
  select(slice: number): void;
}

export const sliceStrip = (onSelect: (slice: number) => void): SliceStrip => {
  const element = h('div', { class: 'strip', attrs: { role: 'group', 'aria-label': 'Slices' } });
  const select = (slice: number): void => {
    for (const [i, button] of [...element.children].entries()) button.setAttribute('aria-pressed', String(i === slice));
  };
  return {
    element,
    select,
    show(slices, window, selected) {
      if (element.children.length !== slices.length)
        element.replaceChildren(...slices.map((_, i) =>
          h('button', { attrs: { type: 'button', 'aria-label': `Slice ${i + 1}` }, on: { click: () => onSelect(i) } }, h('canvas'), String(i + 1))));
      for (const [i, canvas] of [...element.querySelectorAll('canvas')].entries()) drawSlice(canvas, slices[i]!, window);
      select(selected);
    },
  };
};
