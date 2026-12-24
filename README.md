# mr-qa-common

Code shared by [fmri-qa](https://github.com/jstorrs/fmri-qa) and acr-mr-qa.

| Package | What it holds |
| --- | --- |
| [mr-qa-report-kit](packages/mr-qa-report-kit/) | The HTML reports' stylesheet, print layouts, inspector review and markup builders |
| [mr-qa-scan-kit](packages/mr-qa-scan-kit/) | DICOM import with dcm2niix, NIfTI decoding, atomic file writes and the shared error classes |
| [mr-qa-phantom-kit](packages/mr-qa-phantom-kit/) | The analytic k-space simulator behind the synthetic phantoms |
| [mr-qa-web-build](packages/mr-qa-web-build/) | The browser pages' build tooling: vendoring Pyodide and wheels, licence notices and link checks |
| [@mr-qa/web-kit](packages/web-kit/) | The offline web page's shared TypeScript: DICOM and NIfTI intake, conversion, runs, saved sessions and the Pyodide worker |
| [@qa-shell/nifti-viewer](packages/nifti-viewer/) | The NIfTI image viewer |

## Develop

```console
$ make sync
$ make check
$ npm ci
$ make web-check
```

The npm packages need Node 22.12 or later.

## Release

Raise `version` in the package's `pyproject.toml` or `package.json` and merge to
`main`. CI then publishes the wheel or npm tarball as a GitHub release named
`<package>-<version>`, such as `web-kit-0.1.0`. Each project pins that file by
URL, so a change here reaches a project only when its pin moves. In the project,
`python -m mrqa_web_build pins` checks that no pin was missed.
