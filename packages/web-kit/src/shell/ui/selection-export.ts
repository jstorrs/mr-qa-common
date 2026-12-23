import { predictLength } from 'client-zip';
import { safeZipName, suggestedZipName } from '../../core/export-name';
import { categories, type ExportEntry, type SelectionExport } from '../../core/selection-export';
import type { StudySeries } from '../../core/types';
import type { IntakeArea } from '../intake-ui';
import { formatSize, plural } from './format';

/** `prefix` starts the suggested file name, e.g. `ACR-QA`. */
export const mountSelectionExport = (
  area: Pick<IntakeArea, 'hasSeries' | 'phase' | 'isNifti' | 'selected' | 'allowed'>,
  prefix: string,
  save: (name: string, entries: readonly ExportEntry[], bytes: number) => Promise<void>,
) => {
  const panel = document.querySelector<HTMLElement>('#download')!;
  const options = panel.querySelector<HTMLFieldSetElement>('#zip-options')!;
  const name = panel.querySelector<HTMLInputElement>('#zip-name')!;
  const button = panel.querySelector<HTMLButtonElement>('#download-all')!;
  const size = panel.querySelector<HTMLElement>('#zip-size')!;
  const warning = panel.querySelector<HTMLElement>('#zip-warning')!;
  const choices = categories.map((category) => ({ category, box: options.querySelector<HTMLInputElement>(`#zip-${category}`)! }));
  let edited = false;
  let suggestion = '';
  let entries: ExportEntry[] = [];
  let bytes = 0;

  name.addEventListener('input', () => { edited = name.value.trim() !== ''; });
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    name.value = safeZipName(name.value.trim() || suggestion, prefix);
    void save(name.value, entries, bytes);
  });

  return (ready: boolean, plan: (selected: readonly StudySeries[]) => SelectionExport): void => {
    panel.hidden = !area.hasSeries();
    if (area.phase() === 'scanning') {
      edited = false;
      for (const { box } of choices) box.checked = true;
    }
    button.setAttribute('aria-disabled', 'true');
    name.disabled = options.disabled = !ready;
    entries = [];
    options.onchange = null;
    if (panel.hidden || !ready) return;

    if (area.isNifti()) choices[0]!.box.checked = false;
    const selected = area.selected();
    suggestion = suggestedZipName(selected, prefix);
    if (!edited) name.value = suggestion;
    const files = plan(selected);
    const update = (): void => {
      entries = files.entries(choices.filter(({ box }) => box.checked).map(({ category }) => category));
      bytes = Number(predictLength(entries));
      warning.hidden = !choices[0]!.box.checked || !files.dicom.length;
      button.setAttribute('aria-disabled', String(!entries.length || !area.allowed()));
      size.textContent = !selected.length ? 'Check Use to select series for download.'
        : !area.allowed() ? 'Resolve the scanner and date selection above before downloading.'
        : !entries.length ? 'Choose at least one available file type.'
        : `${plural(entries.length, 'file')} · About ${formatSize(bytes)}`;
    };
    for (const { category, box } of choices) box.disabled = !files[category].length;
    options.onchange = update;
    update();
  };
};
