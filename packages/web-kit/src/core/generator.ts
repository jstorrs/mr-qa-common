/**
 * A synthetic-scan generator page's settings, apart from its DOM: the form's fields, the presets, and how pixels are
 * shown. The defaults, limits and presets come from the project's Python, which checks the settings again.
 */

/** What the project's Python exports for the form: a flat object of settings, and limits for the numbers. */
export interface FormSpec<S> {
  readonly defaults: S;
  readonly limits: Readonly<Record<string, readonly [number, number]>>;
  readonly presets: readonly Preset[];
}

/** A ready-made scan: only the settings that differ from the defaults. */
export interface Preset {
  readonly key: string;
  readonly label: string;
  readonly note: string;
  readonly settings: Readonly<Record<string, number | string>>;
}

export interface NumberField {
  readonly kind: 'number';
  readonly name: string;
  readonly label: string;
  readonly unit: string;
  readonly step: number;
  /** Only multiples of `step` from the lower limit are valid, not just what the arrow keys give. */
  readonly whole?: boolean;
  readonly help?: string;
}
export interface ChoiceField {
  readonly kind: 'choice';
  readonly name: string;
  readonly label: string;
  readonly options: readonly (readonly [value: string, label: string])[];
  readonly help?: string;
  /** Give the control the whole width, under its label. */
  readonly wide?: boolean;
}
export type Field = NumberField | ChoiceField;

export interface FieldGroup {
  readonly title: string;
  readonly fields: readonly Field[];
}

export interface Presets<S> {
  /** The defaults with `preset`'s changes, keeping the `kept` settings of `current`. */
  apply(preset: Preset, current: S): S;
  /** The preset `entered` is exactly, if any. */
  matching(entered: S): Preset | undefined;
}

/** `kept`: settings a preset leaves as they are. `normalize` settles those that make no difference before comparing. */
export const presetsOf = <S extends object>(
  { defaults, presets }: Pick<FormSpec<S>, 'defaults' | 'presets'>,
  kept: readonly (keyof S)[],
  normalize: (settings: S) => S = (s) => s,
): Presets<S> => {
  const apply = (preset: Preset, current: S): S => ({
    ...defaults,
    ...Object.fromEntries(kept.map((name) => [name, current[name] ?? defaults[name]])),
    ...preset.settings,
  });
  const text = (settings: S): string => JSON.stringify(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    apply,
    matching: (entered) => {
      const settings = normalize(entered);
      return presets.find((preset) => text(apply(preset, settings)) === text(settings));
    },
  };
};

/** The file beside the generated scans that records the settings and the expected readings. */
export const GROUND_TRUTH = 'ground-truth.json';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Read a downloaded `ground-truth.json` made by `generator`: the whole object, and its settings with absent ones
 * defaulted. Throws, saying what is wrong, for anything else. A setting whose default is not a number or a string is
 * the caller's to check.
 */
export const readGroundTruth = <S extends object>(text: string, generator: string, defaults: S): { settings: S; raw: Record<string, unknown> } => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not JSON. Choose the ground-truth.json from a generated scan.');
  }
  if (!isRecord(raw) || raw['generator'] !== generator || !isRecord(raw['settings'])) {
    throw new Error('This is not a ground-truth.json from this page.');
  }
  for (const [name, value] of Object.entries(raw['settings'])) {
    if (!Object.hasOwn(defaults, name)) throw new Error(`The file has a setting this page does not know: ${name}.`);
    const wanted = typeof defaults[name as keyof S];
    if (wanted !== 'object' && typeof value !== wanted) throw new Error(`The file's ${name} is not a ${wanted}.`);
  }
  return { settings: { ...defaults, ...raw['settings'] }, raw };
};

/** Python's exception text ends with `module.Type: message`; the page shows the message alone. */
export const pythonMessage = (text: string): string => {
  const line = text.trimEnd().split('\n').findLast((l) => /^[\w.]+(Error|Exception): /.test(l));
  return line ? line.replace(/^[\w.]+: /, '') : text;
};

/** Displayed signal range: `low` is black and `high` white. */
export interface DisplayWindow {
  readonly low: number;
  readonly high: number;
}

/** 16-bit pixels as opaque grey RGBA. */
export const toRgba = (pixels: Uint16Array, { low, high }: DisplayWindow): Uint8ClampedArray<ArrayBuffer> => {
  const out = new Uint8ClampedArray(pixels.length * 4);
  const scale = 255 / (high - low);
  for (let i = 0; i < pixels.length; i++) {
    const grey = (pixels[i]! - low) * scale;
    out[4 * i] = out[4 * i + 1] = out[4 * i + 2] = grey;
    out[4 * i + 3] = 255;
  }
  return out;
};

/** Split a buffer of images laid end to end into one view per image, per series. Throws when the sizes disagree. */
export const splitPixels = (
  series: readonly { readonly shape: readonly [images: number, rows: number, columns: number] }[],
  buffer: ArrayBuffer,
): Uint16Array<ArrayBuffer>[][] => {
  const described = series.reduce((n, { shape: [images, rows, columns] }) => n + images * rows * columns * 2, 0);
  if (described !== buffer.byteLength) throw new Error(`the images hold ${buffer.byteLength} bytes, the summary describes ${described}`);
  let at = 0;
  return series.map(({ shape: [images, rows, columns] }) =>
    Array.from({ length: images }, () => {
      const image = new Uint16Array(buffer, at, rows * columns);
      at += image.byteLength;
      return image;
    }),
  );
};
