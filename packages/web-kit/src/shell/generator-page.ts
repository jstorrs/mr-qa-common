/**
 * A generator page around its worker: booting, generating, the download and loading saved settings back. The page's HTML
 * has these ids: `settings` (the form), `fields`, `generate`, `status`, `progress`, `error`, `stale`, `result`,
 * `download`, `load`, `load-file`, `about` and `notices`. `generator.css` styles them.
 *
 * `body[data-state]` is `booting`, `ready`, `generating` or `failed`.
 */
import { pythonMessage } from '../core/generator';
import { mountAbout } from './about';
import { saveBlob } from './download';
import { takeAssets } from './embedded-assets';
import { GENERATOR_STAGES, type FromGenerator, type ToGenerator } from './generator-protocol';

/** The element with this id, which the page's HTML must have. */
export const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from the page`);
  return el as T;
};

export interface Request {
  /** The arguments of the module's `generate`: the settings as JSON, and any others. */
  readonly args: readonly string[];
  /** The download's file name. */
  readonly name: string;
}

export interface GeneratorPageOptions {
  readonly worker: Worker;
  /** What the form asks for, or null when it holds something invalid. */
  readonly read: () => Request | null;
  /** Show what was made. The archive is the ZIP on offer. */
  readonly show: (summary: string, pixels: ArrayBuffer, archive: Blob) => void;
  /** Put the settings of a saved `ground-truth.json` in the form. Throws, saying what is wrong, for another file. */
  readonly load: (text: string) => void;
  /** What the status says while generating. */
  readonly generating: string;
  /** Generate from the form as soon as Python is ready. */
  readonly generateFirst: boolean;
}

export interface Diagnostics {
  readonly refused: readonly string[];
  readonly violations: readonly string[];
}

export interface GeneratorPage {
  /** Tell the page that the form changed. */
  readonly changed: () => void;
  /** Requests the worker refused and CSP violations it saw, for the e2e tests. */
  readonly diagnostics: () => Diagnostics;
}

type State = 'booting' | 'ready' | 'generating' | 'failed';

export const mountGeneratorPage = ({ worker, read, show, load, generating, generateFirst }: GeneratorPageOptions): GeneratorPage => {
  const form = byId<HTMLFormElement>('settings');
  const progress = byId<HTMLProgressElement>('progress');
  const error = byId('error');
  const refused: string[] = [];
  const violations: string[] = [];
  let state: State = 'booting';
  /** What was last asked for, and what it gave. The ZIP on offer always matches the images shown. */
  let asked: Request | undefined;
  let made: { readonly request: Request; readonly archive: Blob } | undefined;

  const setState = (next: State, message: string): void => {
    state = next;
    document.body.dataset['state'] = next;
    byId('status').textContent = message;
    progress.hidden = next === 'ready' || next === 'failed';
    byId<HTMLButtonElement>('generate').disabled = next !== 'ready';
  };

  const send = (message: ToGenerator): void => worker.postMessage(message);
  const keyOf = (request: Request | null | undefined): string => JSON.stringify(request?.args);

  const changed = (): void => {
    // An invalid form differs from what was made too. `checkValidity` does not pop up the browser's messages.
    byId('stale').hidden = made === undefined || (form.checkValidity() && keyOf(read()) === keyOf(made.request));
  };

  const generate = (): void => {
    if (state !== 'ready') return;
    const request = read();
    if (!request) return;
    error.textContent = '';
    asked = request;
    progress.removeAttribute('value');
    progress.max = 1;
    setState('generating', generating);
    send({ type: 'generate', args: request.args });
  };

  const fail = (message: string): void => {
    worker.terminate();
    error.textContent = message;
    setState('failed', 'The generator stopped. Reload the page to start it again.');
  };

  const receive = (message: FromGenerator): void => {
    switch (message.type) {
      case 'stage':
        progress.value = GENERATOR_STAGES.indexOf(message.name) + 1;
        return;
      case 'ready':
        setState('ready', '');
        if (generateFirst) generate();
        return;
      case 'progress':
        progress.value = message.value;
        return;
      case 'generated':
        made = { request: asked!, archive: new Blob([message.archive], { type: 'application/zip' }) };
        byId('result').hidden = false; // first, so that `show` can measure it
        show(message.summary, message.pixels, made.archive);
        setState('ready', 'Images ready.');
        changed();
        return;
      case 'rejected':
        error.textContent = pythonMessage(message.message);
        setState('ready', 'Nothing was generated.');
        return;
      case 'failed':
        fail(message.message);
        return;
      case 'refused':
        refused.push(message.url);
        return;
      case 'violation':
        violations.push(`${message.directive} ${message.blocked}`);
        return;
    }
  };

  worker.addEventListener('message', (e: MessageEvent<FromGenerator>) => receive(e.data));
  worker.addEventListener('error', (e) => fail(e.message || 'The worker failed.'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    generate();
  });
  byId('download').addEventListener('click', () => made && saveBlob(made.request.name, made.archive));

  const file = byId<HTMLInputElement>('load-file');
  byId('load').addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const [chosen] = file.files ?? [];
    if (!chosen) return;
    try {
      load(await chosen.text());
      error.textContent = '';
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : String(e);
    }
    file.value = ''; // choosing the same file again still fires `change`
  });

  mountAbout(byId<HTMLDetailsElement>('about'), byId('notices'));
  progress.max = GENERATOR_STAGES.length;
  setState('booting', 'Starting the generator. This takes a moment.');
  try {
    send({ type: 'boot', assets: takeAssets() });
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  return { changed, diagnostics: () => ({ refused: [...refused], violations: [...violations] }) };
};
