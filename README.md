# mr-qa-common

Code shared by [fmri-qa](https://github.com/jstorrs/fmri-qa) and acr-mr-qa.

| Package | What it holds |
| --- | --- |
| [mr-qa-report-kit](packages/mr-qa-report-kit/) | The HTML reports' stylesheet, print layouts, inspector review and markup builders |

## Develop

```console
$ make sync
$ make check
```

## Release

Raise `version` in the package's `pyproject.toml` and merge to `main`. CI then
publishes the wheel as a GitHub release named `mr-qa-report-kit-<version>`. Each
project pins that wheel by URL, so a change here reaches a project only when
its pin moves.
