# mr-qa-scan-kit

What fmri-qa and acr-mr-qa have in common between a scanner's files and their
own analyses.

| Module | What it does | Needs |
| --- | --- | --- |
| `convert.session` | Converts a DICOM directory with dcm2niix and files each series under a readable name | `[convert]` |
| `convert.flags`, `convert.naming`, `convert.filing` | The dcm2niix flags and file names an import uses, with no files or processes, so a browser page can follow them | |
| `nifti` | Decodes NIfTI bytes | `[nifti]` |
| `page.naming`, `page.series`, `page.bridge` | What a browser page's Python worker calls: file names from bytes, one series run with its failure as a value, and strict JSON out | |
| `documents` | Strict JSON text, the same from a command and a page | |
| `versions` | The installed version of a distribution | |
| `sidecar`, `paths` | Parses a BIDS sidecar, and finds the one beside a NIfTI | |
| `rename` | Writes a file or moves a directory into place, all or nothing | |
| `path_arguments` | Expands wildcards and compares paths for a command line | |
| `exceptions`, `warn` | The error classes both projects build on, and warnings that name the caller's line | |
| `testing` | A stub dcm2niix for tests | |

The base install needs only the Python standard library.

```python
from mrqa_scan_kit.convert.session import import_dicom

result = import_dicom("dicom/", "nifti/")
for series in result.series:
    print(series.path)
```

Every error is a `mrqa_scan_kit.exceptions.MrQaError`. Each project derives its
own errors from it, so catching `MrQaError` catches anything either raises.
