/** The Report view: the pages to save and print, one at a time, in a frame that runs nothing. */
import { openReport } from './results';
import { h } from './h';
import { saveBlob } from '../download';

export interface Page {
  readonly id: string;
  readonly label: string;
  readonly stem: string;
  readonly html: string;
}

export interface Reports {
  /** Choose a page. It is drawn when the view is. */
  choose(id: string): void;
  draw(): void;
}

/** Print a page without running it: `allow-modals` permits the print dialog, and no script may run. */
const print = ({ stem, html }: Page): void => {
  document.getElementById('print-frame')?.remove();
  const frame = h('iframe', { attrs: { id: 'print-frame', sandbox: 'allow-same-origin allow-modals', title: `Print ${stem}`, 'aria-hidden': 'true', tabindex: -1 } });
  frame.addEventListener('load', () => frame.contentWindow?.print(), { once: true });
  frame.srcdoc = html;
  document.body.append(frame);
};

export const mountReports = (host: HTMLElement, preview: HTMLIFrameElement, pages: () => readonly Page[]): Reports => {
  let chosen = '';
  let drawn: string | undefined;
  const choices = h('div', { class: 'row', attrs: { role: 'group', 'aria-label': 'Reports' } });
  const page = (): Page | undefined => pages().find((p) => p.id === chosen) ?? pages()[0];
  const action = (id: string, words: string, act: (p: Page) => void, name = ''): HTMLElement =>
    h('button', { class: name, attrs: { type: 'button', id }, on: { click: () => { const p = page(); if (p) act(p); } } }, words);
  host.prepend(h('div', { class: 'row bar' }, choices, h('span', { class: 'spacer' }),
    action('open-report', 'Open in a new tab', openReport),
    action('save-report', 'Save HTML', ({ stem, html }) => saveBlob(`${stem}.html`, new Blob([html], { type: 'text/html' }))),
    action('print-report', 'Print or save PDF', print, 'primary')));
  const draw = (): void => {
    const current = page();
    choices.replaceChildren(...pages().map((p) =>
      h('button', { class: 'plain', data: { page: p.id }, attrs: { type: 'button', 'aria-pressed': String(p.id === current?.id) }, on: { click: () => { chosen = p.id; draw(); host.querySelector<HTMLElement>(`[data-page="${CSS.escape(p.id)}"]`)?.focus(); } } }, p.label)));
    preview.hidden = !current;
    if (!current) {
      preview.removeAttribute('srcdoc');
      delete preview.dataset['stem'];
    } else if (drawn !== current.html) {
      preview.srcdoc = current.html;
      preview.title = `Report for ${current.stem}`;
      preview.dataset['stem'] = current.stem;
    }
    drawn = current?.html;
  };
  return { choose: (id) => { chosen = id; }, draw };
};
