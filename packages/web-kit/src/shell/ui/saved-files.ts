import { saveBlob } from '../download';
import type { ScanInput } from '../source';
import { h } from './h';
import { openReport } from './results';

/** Partial exports can contain saved records and pages without the data needed for a complete run. */
export const showSavedFiles = (files: readonly ScanInput[], notify: (message: string, kind: 'error') => void): void => {
  const section = document.getElementById('saved-files')!;
  section.hidden = !files.length;
  section.querySelector('.pick')!.replaceChildren(...files.map(({ source }) => {
    const html = source.name.endsWith('.html');
    const button = h('button', { attrs: { type: 'button' } }, `${html ? 'Open' : 'Save'} ${source.name}`);
    button.addEventListener('click', async () => {
      try {
        const bytes = await source.bytes();
        if (!button.isConnected) return;
        if (html) openReport({ stem: source.name, html: new TextDecoder().decode(bytes) });
        else saveBlob(source.name, new Blob([bytes], { type: 'application/json' }));
      } catch (error) {
        notify(`Could not read ${source.name}: ${error}`, 'error');
      }
    });
    return button;
  }));
};
