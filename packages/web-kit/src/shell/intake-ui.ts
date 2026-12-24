/**
 * The intake area: open DICOM (folder, files, .zip archives, drag and drop), scan the headers, show the scanner/date study tree and keep the selection. Adapted from the wiring in dicom-util's src/main.ts: no
 * "listing" notice, no restore of the previous set, no export or viewer hooks. Each project draws its own tree.
 */
import { selectNone } from '../core/selection';
import type { Selection } from '../core/selection';
import { buildTree } from '../core/tree';
import type { SessionFormat } from '../core/session-index';
import { studiesOf } from '../core/studies';
import type { Instance, SeriesKey, SeriesNode, StudySeries } from '../core/types';
import { openSession, type SessionFiles } from './session';
import { expandArchives } from './archive';
import { readNiftiFiles, requireCompleteNiftiArchive } from './nifti-intake';
import { grabDropped, hasDirectoryPicker, pickDirectoryHandle, pickedFromFiles, readDropped, walkHandle } from './intake';
import type { Intake, WalkOptions } from './intake';
import { niftiSeries, type GeometryCheck } from './nifti-series';
import { nextPhase } from './phase';
import type { Phase } from './phase';
import { scan } from './scan';
import type { RejectedFile, SkippedFile } from './scan';
import { mountGlobalErrors } from './ui/errors';
import { formatSize, plural } from './ui/format';
import { mountLog } from './ui/log';
import type { Log } from './ui/log';
import { mountOutcome } from './ui/outcome';
import type { Outcome } from './ui/outcome';
import { mountProgress } from './ui/progress';
import type { Progress } from './ui/progress';
import { buildSkipped } from './ui/skipped';

interface State {
  phase: Phase;
  studies: StudySeries[][];
  patientCount: number;
  duplicates: readonly Instance[];
  skipped: readonly SkippedFile[];
  rejected: readonly RejectedFile[];
  instanceCount: number;
  series: ReadonlyMap<SeriesKey, StudySeries>;
  selection: Selection;
}

const emptyState = (phase: Phase): State => ({
  phase,
  studies: [],
  patientCount: 0,
  duplicates: [],
  skipped: [],
  rejected: [],
  instanceCount: 0,
  series: new Map(),
  selection: selectNone(),
});

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from the page`);
  return el as T;
};

/** A project's own tree of the opened series. */
export interface SeriesView {
  readonly el: HTMLElement;
  /** Update checkbox states in place (keeps open/closed state of the groups). */
  sync(selection: Selection): void;
  /** Whether "Select all" may take this series. */
  selectable(key: SeriesKey): boolean;
  /** Whether the current selection may be processed and exported. */
  allowed(): boolean;
}

/** What a project's `restore` returns must at least say which studies to show. */
export interface RestoredSet {
  readonly studies: StudySeries[][];
}

export interface IntakeOptions<R extends string, V extends SeriesView, S extends RestoredSet> {
  readonly initiallyReady?: boolean;
  readonly format: SessionFormat<R>;
  readonly restore: (session: SessionFiles<R>, studies: SeriesNode[][], signal: AbortSignal) => Promise<S>;
  /** Draw the tree. `restored` is set when the series come from a saved session. */
  readonly buildView: (studies: StudySeries[][], restored: S | null, select: (selection: Selection) => void) => { readonly view: V; readonly selection: Selection };
  readonly checkGeometry?: GeometryCheck;
}

export interface IntakeArea<V extends SeriesView = SeriesView, S extends RestoredSet = RestoredSet> {
  readonly log: Log;
  readonly progress: Progress;
  /** Show and announce the outcome of the last task (cleared when the next one starts). */
  readonly notify: Outcome['notify'];
  /** The selected series, in tree order. */
  selected(): StudySeries[];
  hasSeries(): boolean;
  /** The session just opened, once. */
  takeRestored(): S | null;
  /** The tree on the page, or null when no set is open. */
  view(): V | null;
  allowed(): boolean;
  isNifti(): boolean;
  /** Enable or disable opening and selection controls as the Python runtime becomes available. */
  setEnabled(enabled: boolean): void;
  /** Open files the page made itself, as if they had been chosen. Resolves when they are on the page. */
  openFiles(files: readonly File[]): Promise<void>;
  /** Called after the phase or the selection changed. */
  onChange(cb: () => void): void;
  phase(): Phase;
  /**
   * Run a long task with the page in `working`: the tree and the open buttons are inert, drops are ignored, and Cancel
   * aborts `signal`. Rejects if the page is not `ready`.
   */
  runExclusive(label: string, task: (signal: AbortSignal) => Promise<void>): Promise<void>;
}

const FOUND_EVERY_MS = 100;

export const mountIntake = <R extends string, V extends SeriesView, S extends RestoredSet>(options: IntakeOptions<R, V, S>): IntakeArea<V, S> => {
  const log = mountLog($<HTMLDetailsElement>('log'), $('log-list'));
  const progress = mountProgress($<HTMLProgressElement>('progress'), $('progress-text'), $<HTMLButtonElement>('cancel'), $('status'));
  const outcome = mountOutcome($('outcome'));
  mountGlobalErrors(window, { log, notify: outcome.notify, current: () => $('outcome').textContent ?? '' });

  let state = emptyState('empty');
  let view: V | null = null;
  let generation = 0;
  let abort: AbortController | null = null;
  let enabled = options.initiallyReady ?? false;
  let restored: S | null = null;
  const isNifti = () => !!state.studies[0]?.[0] && 'nifti' in state.studies[0][0];
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const cb of listeners)
      try {
        cb();
      } catch (e) {
        log(`Handler failed: ${e instanceof Error ? e.message : String(e)}`);
      }
  };

  const renderCounts = (s: State): void => {
    const studies = s.studies.length;
    const c = {
      patients: s.patientCount,
      studies,
      series: s.series.size,
      instances: s.instanceCount,
      skipped: s.skipped.length,
      rejected: s.rejected.length,
      duplicates: s.duplicates.length,
    };
    const el = $('counts');
    for (const [k, v] of Object.entries(c)) el.dataset[`count${k[0]!.toUpperCase()}${k.slice(1)}`] = String(v);
    el.textContent =
      `${plural(studies, 'study', 'studies')}, ${plural(c.series, 'series', 'series')}, ${plural(c.instances, isNifti() ? 'NIfTI image' : 'DICOM file')}` +
      (c.skipped + c.rejected + c.duplicates > 0 ? ` · ${c.skipped} skipped, ${c.rejected} rejected, ${c.duplicates} duplicate` : '');
  };

  const selectedTotals = (s: State) => {
    let series = 0;
    let files = 0;
    let bytes = 0;
    for (const k of s.selection) {
      const n = s.series.get(k);
      if (!n) continue;
      series++;
      files += 'nifti' in n ? 1 : n.instances.length;
      bytes += n.bytes;
    }
    return { series, files, bytes };
  };

  const renderSummary = (s: State): void => {
    const t = selectedTotals(s);
    const el = $('summary');
    el.dataset['countSeries'] = String(t.series);
    el.dataset['countFiles'] = String(t.files);
    el.textContent = `${plural(t.series, 'series', 'series')}, ${plural(t.files, 'file')}, ${formatSize(t.bytes)} selected`;
  };

  /** Mirror the phase into the DOM. Never touches the tree. */
  const applyPhase = (phase: Phase): void => {
    document.body.dataset['state'] = phase;
    const working = phase === 'working';
    // Keep completed reports and downloads accessible while later series run.
    for (const control of $('tree-host').querySelectorAll<HTMLElement>('input, select')) control.inert = working || !enabled;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action^="open-"], #select-all, #select-none')) b.disabled = working || !enabled;
    for (const input of document.querySelectorAll<HTMLInputElement>('#open-folder, #open-files')) input.disabled = working || !enabled;
  };

  const setPhase = (phase: Phase): void => {
    state = { ...state, phase };
    applyPhase(phase);
    changed();
  };

  /** Rebuild the tree DOM from `s`. Selection-only changes use `view.sync` instead. */
  const render = (s: Omit<State, 'selection'>): void => {
    state = { ...s, selection: selectNone() };
    $('tree-host').replaceChildren();
    $('skipped-host').replaceChildren();
    view = null;
    if (s.phase === 'ready' || s.phase === 'working') {
      const built = options.buildView(s.studies, restored, setSelection);
      view = built.view;
      state = { ...state, selection: built.selection };
      $('tree-host').append(view.el);
      const skipped = buildSkipped(s.skipped, s.rejected, s.duplicates);
      if (skipped) $('skipped-host').append(skipped);
      renderCounts(state);
      renderSummary(state);
    }
    applyPhase(s.phase);
    changed();
  };

  const setSelection = (selection: Selection): void => {
    state = { ...state, selection };
    view?.sync(selection);
    renderSummary(state);
    changed();
  };

  // ---- opening a set ---------------------------------------------------------

  /** Leave `scanning` without a new tree. */
  const abandon = (): void => {
    progress.end();
    render(emptyState(nextPhase(state.phase, { type: 'abandon', hasPrevious: false }) ?? 'empty'));
  };

  const cancel = (): void => {
    abort?.abort();
    generation++;
    abandon();
  };

  const open = async (read: (opts: WalkOptions) => Promise<Intake>): Promise<void> => {
    if (!enabled) return;
    const next = nextPhase(state.phase, 'open');
    if (next === null) return; // a task is running
    outcome.clear();
    abort?.abort();
    const mine = new AbortController();
    abort = mine;
    const gen = ++generation;
    const current = (): boolean => gen === generation;
    const signal = mine.signal;
    restored = null;
    render(emptyState(next));
    progress.start('Reading files…', { onCancel: cancel });
    try {
      let lastShown = 0;
      const onFound = (n: number): void => {
        const now = performance.now();
        if (!current() || now - lastShown < FOUND_EVERY_MS) return;
        lastShown = now;
        progress.update({ done: 0, total: 0, text: `Reading files… ${n.toLocaleString('en-US')} files` });
      };
      const intake = await read({ signal, onFound });
      if (!current()) return;
      if (intake.files.length === 0) {
        log(intake.error !== undefined ? `Could not read: ${intake.error}` : 'No files found.');
        abandon();
        return;
      }
      if (intake.errors > 0) log(`${plural(intake.errors, 'entry', 'entries')} could not be read and were skipped (first: ${intake.error ?? 'unknown'}).`);
      // ZIP archives become their entries (one level, read lazily). Plain files pass through.
      const expanded = await expandArchives(intake.files, { signal, onFound });
      if (!current() || signal.aborted) return;
      for (const a of expanded.archives) log(`${a.relPath}: ${plural(a.entries, 'entry', 'entries')}`);
      const session = await openSession(expanded, signal, options.format);
      if (!current() || signal.aborted) return;
      if (session && intake.errors) throw new Error('Some files in the saved session were unreadable.');
      if (!session && expanded.inputs.some(({ relPath }) => /\.nii(?:\.gz)?$/i.test(relPath))) {
        requireCompleteNiftiArchive(expanded.skipped);
        const direct = await readNiftiFiles(expanded.inputs, { signal });
        if (!current() || signal.aborted) return;
        const images = await niftiSeries(direct.groups, signal, options.checkGeometry);
        if (!current() || signal.aborted) return;
        if (direct.missingSidecars.length > 0) log(`JSON sidecar missing for ${direct.missingSidecars.join(', ')}. Echo time may need manual review.`);
        render({ ...emptyState('ready'), studies: studiesOf(images), instanceCount: images.length,
          series: new Map(images.map((image) => [image.key, image])) });
        progress.end(`Opened ${plural(images.length, 'NIfTI image')}.`);
        if (direct.omittedGroundTruths.length > 0) log(`Simulation settings left out: ${direct.omittedGroundTruths.join(', ')}.`);
        if (direct.omittedReports.length > 0) {
          log(`Previous reports left out: ${direct.omittedReports.join(', ')}.`);
          outcome.notify(`Opened the NIfTI files. Left out ${plural(direct.omittedReports.length, 'previous report')}; see Messages for details.`, 'ok');
        }
        return;
      }
      const inputs = session?.dicom ?? expanded.inputs;
      progress.start(`0 / ${inputs.length.toLocaleString('en-US')} files scanned`, { onCancel: cancel });
      const res = await scan(inputs, {
        signal,
        onProgress: (p) =>
          current() &&
          progress.update({
            done: p.scanned,
            total: p.total,
            text: `${p.scanned.toLocaleString('en-US')} / ${p.total.toLocaleString('en-US')} files scanned · ${p.instances.toLocaleString('en-US')} DICOM instances`,
          }),
      });
      if (!res || !current()) return;
      const { patients, duplicates } = buildTree(res.instances);
      const series = new Map<SeriesKey, SeriesNode>();
      for (const p of patients) for (const st of p.studies) for (const se of st.series) series.set(se.key, se);
      const dicomStudies = studiesOf([...series.values()]);
      if (session) {
        progress.start('Restoring exported files…', { onCancel: cancel });
        const saved = await options.restore(session, dicomStudies, signal);
        if (!current() || signal.aborted) return;
        restored = saved;
        const roles = options.format.roles.length > 0;
        const note = session.index
          ? `Opened saved session.${roles ? ' Review the saved assignments before processing.' : ''}`
          : 'Opened saved reports. This export has no scan images.';
        log(note);
        outcome.notify(note, 'ok');
      }
      const studies = restored?.studies ?? dicomStudies;
      const rows: StudySeries[] = studies.flat();
      render({
        phase: nextPhase(state.phase, 'scan-done') ?? 'ready',
        studies,
        patientCount: patients.length,
        duplicates,
        skipped: [...expanded.skipped, ...res.skipped],
        rejected: res.rejected,
        instanceCount: rows.reduce((n, x) => n + ('nifti' in x ? 1 : x.instances.length), 0),
        series: new Map(rows.map((row) => [row.key, row])),
      });
      progress.end(`Scan finished: ${plural(rows.length, 'series', 'series')} found.`);
    } catch (e) {
      if (!current()) return;
      const message = `Could not open: ${e instanceof Error ? e.message : String(e)}`;
      log(message);
      outcome.notify(message, 'error');
      abandon();
    }
  };

  // ---- intake wiring ---------------------------------------------------------

  const folderInput = $<HTMLInputElement>('open-folder');
  const filesInput = $<HTMLInputElement>('open-files');
  for (const input of [folderInput, filesInput]) {
    input.addEventListener('change', () => {
      const files = pickedFromFiles(input.files ?? []);
      input.value = ''; // allow re-selecting the same folder
      if (!enabled) return;
      if (files.length === 0) return;
      if (nextPhase(state.phase, 'open') === null) {
        log('The files arrived while a task was running, so they were not opened. Open them again when the task ends.');
        return;
      }
      void open(() => Promise.resolve({ files, errors: 0 }));
    });
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action="open-files"]')) b.addEventListener('click', () => { if (enabled) filesInput.click(); });

  // The directory picker where available (no "Upload N files?" prompt), else the webkitdirectory input. The picker
  // runs before `open`, so cancelling it keeps the current set.
  let pickerFailed = false;
  const openFolder = async (): Promise<void> => {
    if (!enabled) return;
    // Synchronous click: the input chooser needs the user activation, which an awaited picker would have used up.
    if (!hasDirectoryPicker() || pickerFailed) return folderInput.click();
    let handle;
    try {
      handle = await pickDirectoryHandle();
    } catch (e) {
      pickerFailed = true;
      log(`Folder picker unavailable (${e instanceof Error ? e.message : String(e)}). Click Open folder again to use the file chooser.`);
      return;
    }
    if (handle) void open((o) => walkHandle(handle, o));
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action="open-folder"]')) b.addEventListener('click', () => { if (enabled) void openFolder(); });

  let dragDepth = 0;
  const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  // A drop inside a modal (including the viewer's shadow DOM) must not replace the study behind it.
  const dropsAllowed = (event: DragEvent): boolean => enabled && nextPhase(state.phase, 'open') !== null &&
    !event.composedPath().some((node) => node instanceof HTMLDialogElement && node.open);
  document.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (!dropsAllowed(e)) return;
    dragDepth++;
    document.body.classList.add('dragging');
  });
  document.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  document.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('dragging');
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    if (!e.dataTransfer || !hasFiles(e) || !dropsAllowed(e)) return;
    const grabbed = grabDropped(e.dataTransfer); // synchronous: the DataTransfer is dead after the first await
    if (grabbed.entries.length + grabbed.loose.length === 0) {
      log('Nothing to open in that drop.'); // keeps the current set
      return;
    }
    void open((o) => readDropped(grabbed, o));
  });

  $('select-all').addEventListener('click', () => { if (enabled) setSelection(new Set([...state.series.keys()].filter((k) => view?.selectable(k) ?? true))); });
  $('select-none').addEventListener('click', () => { if (enabled) setSelection(selectNone()); });

  const runExclusive: IntakeArea['runExclusive'] = async (label, task) => {
    const next = nextPhase(state.phase, 'work-begin');
    if (next === null) throw new Error(`Cannot start "${label}" while the page is ${state.phase}`);
    const gen = generation;
    outcome.clear();
    const ctl = new AbortController();
    setPhase(next); // no render: the tree DOM stays as it is
    progress.start(label, { onCancel: () => ctl.abort() });
    try {
      await task(ctl.signal);
    } finally {
      progress.end();
      if (gen === generation) {
        const back = nextPhase(state.phase, 'work-end');
        if (back !== null) setPhase(back);
      }
    }
  };

  render(state);
  return {
    log,
    progress,
    notify: outcome.notify,
    takeRestored: () => {
      const saved = restored;
      restored = null;
      return saved;
    },
    hasSeries: () => state.series.size > 0,
    selected: () => state.studies.flat().filter((s) => state.selection.has(s.key)),
    allowed: () => view?.allowed() ?? false,
    view: () => view,
    isNifti,
    openFiles: (files) => open(() => Promise.resolve({ files: pickedFromFiles(files), errors: 0 })),
    setEnabled: (value) => {
      enabled = value;
      if (!enabled && state.phase === 'scanning') cancel();
      applyPhase(state.phase);
      changed();
    },
    onChange: (cb) => void listeners.add(cb),
    phase: () => state.phase,
    runExclusive,
  };
};
