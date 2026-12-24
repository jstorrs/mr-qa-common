/**
 * Simulating a scan inside a QA page: the settings, the images they give, what a perfect analysis would read, and the
 * button that analyzes them. The project supplies its form, how its images are shown and its expected readings.
 * `simulator.css` styles it. `data-state` on the element is `starting`, `ready`, `simulating` or `failed`.
 */
import { pythonMessage, type Preset } from '../core/generator';
import type { Generated } from './pyodide-protocol';
import type { Python } from './python';
import { saveBlob } from './download';
import { h } from './ui/h';

export interface Request {
  /** The arguments of the simulator's `generate`: the settings as JSON, and any others. */
  readonly args: readonly string[];
  /** The ZIP's file name. */
  readonly name: string;
}

export interface Simulated extends Generated {
  readonly request: Request;
}

export interface SimulatorForm {
  /** What the form asks for, or null when it holds something invalid. */
  read(): Request | null;
  /** Put a ready-made scan in the form. */
  preset(key: string): void;
  /** Put the settings of a saved `ground-truth.json` in the form. Throws, saying what is wrong, for another file. */
  load(text: string): void;
}

export interface SimulatorOptions {
  readonly host: HTMLElement;
  readonly python: Pick<Python, 'ready' | 'generate'>;
  /** Build the form's controls in `fields`. Call `changed` after every change. */
  readonly mountForm: (form: HTMLFormElement, fields: HTMLElement, changed: () => void) => SimulatorForm;
  /** The images. `show` draws a new scan. */
  readonly viewer: { readonly element: HTMLElement; show(scan: Simulated): void };
  /** Each expected reading as its label and value. */
  readonly expected: (scan: Simulated) => readonly (readonly [label: string, value: string])[];
  /** Said under the expected readings: which tests have no exact answer. */
  readonly expectedNote: string;
  readonly onAnalyze: (scan: Simulated) => void;
  readonly onBack: () => void;
}

export interface Simulator {
  /** Put a ready-made scan in the form and simulate it. */
  start(preset: string): void;
}

type State = 'starting' | 'ready' | 'simulating' | 'failed';

const text = (e: unknown): string => pythonMessage(e instanceof Error ? e.message : String(e));

export const mountSimulator = (options: SimulatorOptions): Simulator => {
  const { python, viewer } = options;
  const button = (words: string, onClick: () => void, name = ''): HTMLButtonElement =>
    h('button', { class: name, attrs: { type: 'button' }, on: { click: onClick } }, words);

  const status = h('p', { class: 'status-line', attrs: { role: 'status' } });
  const progress = h('progress', { attrs: { 'aria-label': 'Simulation progress' } });
  const error = h('p', { class: 'error', attrs: { role: 'alert' } });
  const stale = h('p', { class: 'stale', attrs: { role: 'status', hidden: true } }, 'The settings have changed. Simulate again to update the images.');
  const simulate = h('button', { class: 'primary', attrs: { type: 'submit', id: 'simulate' } }, 'Simulate');
  const fields = h('div');
  const file = h('input', { attrs: { type: 'file', id: 'load-settings-file', accept: '.json,application/json', hidden: true } });
  const form = h('form', { attrs: { id: 'simulator-form', 'aria-label': 'Scan settings' } }, fields);
  const analyze = button('Analyze this scan', () => current() && options.onAnalyze(made!), 'primary');
  analyze.id = 'analyze-simulated';
  const download = button('Download ZIP', () => current() && saveBlob(made!.request.name, new Blob([made!.archive], { type: 'application/zip' })));
  download.id = 'download-simulated';
  const readings = h('tbody', { attrs: { id: 'expected' } });
  const result = h('div', { class: 'stack' }, viewer.element);
  const answers = h('div', { class: 'stack' },
    h('h2', {}, 'Expected readings'), h('table', { class: 'readings' }, readings), h('small', {}, options.expectedNote),
    analyze, download, h('small', {}, 'The ZIP holds NIfTI images with their JSON sidecars, and ground-truth.json with these settings and readings.'));
  const element = h('div', { class: 'simulator' },
    form,
    h('section', { class: 'stack', attrs: { 'aria-label': 'Simulated images' } },
      h('div', { class: 'row' }, simulate, status, h('span', { class: 'spacer' }), button('Load settings', () => file.click()), button('Back to open scans', options.onBack)),
      progress, error, stale, result),
    h('aside', {}, answers));
  simulate.setAttribute('form', form.id);
  options.host.replaceChildren(element, file);

  let state: State = 'starting';
  let wanted = false; // asked for while Python was starting, or while another scan was being made
  let made: Simulated | undefined;
  const keyOf = (request: Request | null): string => JSON.stringify(request?.args);
  /** Whether the images shown are of the settings shown. An invalid form differs from what was made too. */
  const current = (): boolean => made !== undefined && form.checkValidity() && keyOf(controls.read()) === keyOf(made.request);

  const update = (): void => {
    element.dataset['state'] = state;
    status.textContent = state === 'starting' && wanted ? 'Starting the simulator. This takes a moment.' : state === 'simulating' ? 'Simulating the scan…' : '';
    progress.hidden = !(state === 'simulating' || (state === 'starting' && wanted));
    simulate.disabled = state === 'simulating' || state === 'failed';
    result.hidden = answers.hidden = made === undefined;
    const ready = state === 'ready' && current();
    stale.hidden = made === undefined || state === 'simulating' || ready;
    analyze.disabled = download.disabled = !ready;
  };

  const run = async (): Promise<void> => {
    if (state === 'failed') return;
    wanted = true;
    if (state !== 'ready') return update();
    const request = controls.read();
    wanted = false;
    if (!request) return;
    error.textContent = '';
    progress.removeAttribute('value');
    state = 'simulating';
    update();
    try {
      const scan = await python.generate(request.args, (fraction) => { progress.value = fraction; });
      made = { ...scan, request };
      result.hidden = false; // first, so that `show` can measure it
      viewer.show(made);
      readings.replaceChildren(...options.expected(made).map(([label, value]) =>
        h('tr', {}, h('th', { attrs: { scope: 'row' } }, label), h('td', {}, value))));
    } catch (e) {
      error.textContent = text(e);
    }
    state = 'ready';
    update();
    if (wanted) void run();
  };

  const controls: SimulatorForm = options.mountForm(form, fields, () => { if (made) update(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void run();
  });
  file.addEventListener('change', async () => {
    const [chosen] = file.files ?? [];
    if (!chosen) return;
    try {
      controls.load(await chosen.text());
      error.textContent = '';
    } catch (e) {
      error.textContent = text(e);
    }
    file.value = ''; // choosing the same file again still fires `change`
  });
  python.ready.then(
    () => {
      state = 'ready';
      update();
      if (wanted) void run();
    },
    (e: unknown) => {
      state = 'failed';
      error.textContent = `The simulator could not start: ${text(e)}`;
      update();
    },
  );
  update();
  return {
    start(preset) {
      controls.preset(preset);
      void run();
    },
  };
};

/** A tile for each ready-made scan. `picture` styles its image, which is part of one sheet of `columns` by `rows`. */
export const faultTiles = (
  presets: readonly Preset[],
  sheet: { readonly url: string; readonly columns: number; readonly rows: number },
  onPick: (key: string) => void,
): HTMLElement =>
  h('div', { class: 'fault-tiles' }, ...presets.map(({ key, label, note }, i) => {
    const picture = h('span', { attrs: { 'aria-hidden': 'true', role: 'img' } });
    const place = (at: number, of: number): string => (of > 1 ? `${(at / (of - 1)) * 100}%` : '0');
    picture.style.background = `#000 url("${sheet.url}") ${place(i % sheet.columns, sheet.columns)} ${place(Math.floor(i / sheet.columns), sheet.rows)} / ${sheet.columns * 100}% ${sheet.rows * 100}%`;
    return h('button', { data: { preset: key }, attrs: { type: 'button', title: note }, on: { click: () => onPick(key) } }, picture, label);
  }));
