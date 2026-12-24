/** The simulator's form: builds the controls, reads them into settings and writes settings into them. */
import type { Field, FieldGroup, FormSpec, NumberField, Presets } from '../core/generator';
import { h } from './ui/h';

export interface GeneratorForm<S> {
  /** The settings as entered, valid or not. */
  entered(): S;
  /** The settings as entered, or null when a control holds something invalid (the browser then says which). */
  read(): S | null;
  write(settings: S): void;
  /** Put a ready-made scan in the form, keeping what a preset leaves alone. */
  preset(key: string): void;
}

/** A part of the form the project builds itself, for settings that are not one number or one choice each. */
export interface CustomSection<S> {
  readonly element: HTMLElement;
  read(): Partial<S>;
  write(settings: S): void;
}

export interface FormOptions<S> {
  readonly form: HTMLFormElement;
  readonly host: HTMLElement;
  readonly spec: FormSpec<S>;
  readonly presets: Presets<S>;
  /** Groups of fields and custom sections, in the order shown. */
  readonly sections: readonly (FieldGroup | CustomSection<S>)[];
  /** Bring what depends on other controls up to date, after any change. */
  readonly refresh?: (control: (name: string) => HTMLInputElement | HTMLSelectElement) => void;
  readonly onChange: () => void;
}

/** A number box within `limits`. `label` names it where no `<label>` does. */
export const numberInput = (
  [min, max]: readonly [number, number],
  { step, whole = false }: Pick<NumberField, 'step' | 'whole'>,
  label?: string,
): HTMLInputElement => {
  // `any` lets a value loaded from a file sit between steps. Whole-number settings keep their step.
  const input = h('input', { attrs: { type: 'number', min, max, step: whole ? step : 'any', required: true, 'aria-label': label } });
  if (!whole) {
    // Arrow keys still move by `step`, which `any` would make 1.
    input.addEventListener('keydown', (e) => {
      const direction = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
      if (direction === 0 || !Number.isFinite(input.valueAsNumber)) return;
      e.preventDefault();
      const next = Math.min(max, Math.max(min, input.valueAsNumber + direction * step));
      input.value = String(Number(next.toFixed(6)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  return input;
};

const isCustom = <S>(section: FieldGroup | CustomSection<S>): section is CustomSection<S> => 'element' in section;

export const mountForm = <S extends object>({ form, host, spec, presets, sections, refresh, onChange }: FormOptions<S>): GeneratorForm<S> => {
  const controls = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const custom = sections.filter(isCustom);
  const defaults = spec.defaults as Readonly<Record<string, unknown>>;

  const control = (name: string): HTMLInputElement | HTMLSelectElement => {
    const found = controls.get(name);
    if (!found) throw new Error(`the form has no ${name}`);
    return found;
  };

  const build = (field: Field): HTMLInputElement | HTMLSelectElement => {
    if (field.kind === 'choice') return h('select', {}, ...field.options.map(([value, label]) => h('option', { attrs: { value } }, label)));
    const limits = spec.limits[field.name];
    if (!limits) throw new Error(`no limits for ${field.name}`);
    return numberInput(limits, field);
  };

  const row = (field: Field): HTMLElement => {
    const input = build(field);
    input.id = `setting-${field.name}`;
    controls.set(field.name, input);
    const helpId = `${input.id}-help`;
    if (field.help) input.setAttribute('aria-describedby', helpId);
    const unit = field.kind === 'number' && field.unit ? ` (${field.unit})` : '';
    return h('div', { class: field.kind === 'choice' && field.wide ? 'field wide' : 'field' },
      h('label', { attrs: { for: input.id } }, field.label + unit),
      input,
      field.help ? h('small', { attrs: { id: helpId } }, field.help) : null);
  };

  const preset = h('select', { attrs: { id: 'preset', 'aria-describedby': 'preset-note' } },
    ...spec.presets.map((p) => h('option', { attrs: { value: p.key } }, p.label)),
    h('option', { attrs: { value: 'custom', disabled: true, hidden: true } }, 'Custom'));
  const presetNote = h('small', { attrs: { id: 'preset-note' } });

  host.append(
    h('div', { class: 'field preset' }, h('label', { attrs: { for: 'preset' } }, 'Start from'), preset, presetNote),
    ...sections.map((s) => (isCustom(s) ? s.element : h('fieldset', {}, h('legend', {}, s.title), ...s.fields.map(row)))),
  );

  const entered = (): S => ({
    ...spec.defaults,
    ...Object.fromEntries([...controls].map(([name, c]) => [name, typeof defaults[name] === 'number' ? Number(c.value) : c.value])),
    ...Object.assign({}, ...custom.map((s) => s.read())),
  });

  const update = (): void => {
    refresh?.(control);
    const match = presets.matching(entered());
    preset.value = match?.key ?? 'custom';
    presetNote.textContent = match?.note ?? 'Your own settings.';
    onChange();
  };

  const write = (settings: S): void => {
    for (const [name, c] of controls) c.value = String((settings as Readonly<Record<string, unknown>>)[name] ?? defaults[name]);
    for (const section of custom) section.write(settings);
    update();
  };

  form.addEventListener('input', (e) => {
    if (e.target !== preset) update();
  });
  const pick = (key: string): void => {
    const chosen = spec.presets.find((p) => p.key === key);
    if (chosen) write(presets.apply(chosen, entered()));
  };
  preset.addEventListener('change', () => pick(preset.value));

  return {
    preset: pick,
    entered, read: () => (form.reportValidity() ? entered() : null), write };
};
