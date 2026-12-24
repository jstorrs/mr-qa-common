# web-kit

The parts of the offline web page that every MR QA project needs: opening
DICOM and NIfTI files, folders and ZIPs, converting them with dcm2niix, running
the project's Python in Pyodide, following a run, exporting it and reopening the
export. It holds no scan roles, acceptance criteria or metrics. Those stay in
the project.

The package ships TypeScript source. The project's own Vite build compiles it,
so its two workers end up in the project's single HTML file.

## Install

```console
$ npm install https://github.com/jstorrs/mr-qa-common/releases/download/web-kit-0.5.0/mr-qa-web-kit-0.5.0.tgz
```

The project lists the peer dependencies itself, at the versions given here.

## Layout

- `core/` is pure: no DOM, files or workers.
- `shell/` reads files, starts the workers and draws the page's shared controls.
- `build/` is the project's Vite config and its plugins, in plain JavaScript.
- `e2e/browsers.mjs` drives Chrome, Firefox or WebKit for a project's end-to-end tests.

Modules are imported one by one:

```ts
import { startRun } from '@mr-qa/web-kit/core/run';
import { mountIntake } from '@mr-qa/web-kit/shell/intake-ui';
```

Add `/// <reference types="@mr-qa/web-kit/ambient" />` for the build constants and
the dcm2niix glue. The project's Vite config defines `__DCM2NIIX_VERSION__` and
its app version.

## Build

`web/build.json` names the project's pages and what each one carries.
[mr-qa-web-build](../mr-qa-web-build/) describes the file, and vendors Pyodide
and the wheels it lists. The rest is two lines of config and one script:

```js
// web/vite.config.mjs
import { webConfig } from '@mr-qa/web-kit/build/vite.mjs';
export default webConfig(import.meta.dirname);
```

`vite build` makes the first page, `vite build --mode <name>` another, and
`mr-qa-size-check` fails when a page is over its budget.

## Scan generator pages

A page that makes synthetic scans with the project's own Python is built from
`core/generator` and `shell/generator-*`: the form with its presets, the worker,
the download, and loading saved settings back. `shell/slice-viewer` shows the
images. The project supplies:

- a Python module with `generate`, which `shell/generator-worker` describes, and
  the form's defaults, limits and presets as JSON;
- the fields, as `FieldGroup`s;
- the page's HTML, with the ids `shell/generator-page` lists. Import
  `@mr-qa/web-kit/shell/generator.css` for its style.

## What a QA page supplies

- `Shape`: the type of its preflight `facts`, and its `role` names, or `never`
  for a project without roles.
- `SessionFormat`: the name of the session index in an exported ZIP and the
  roles it may hold.
- A Pyodide worker that calls `serveBridge` with the project's Python module.
- A `SeriesView`: the table of series, and which of them may be selected.
- How to read its saved records and write its report index.
- The page's HTML. Import `@mr-qa/web-kit/shell/qa-page.css` for its style, and
  the page's own rules after it.

## Testing a page

- `testing/dicom-bytes`, `testing/zip-bytes` and `testing/instance` build small
  DICOM files, ZIPs and scanned instances for unit tests.
- `e2e/browsers.mjs` drives Chrome, Firefox and WebKit. `e2e/pages.mjs` holds the
  tests every QA page must pass, and `e2e/check.mjs` compares records and ZIPs.
