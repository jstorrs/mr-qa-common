# mr-qa-scan-kit

What fmri-qa and acr-mr-qa have in common between a scanner's files and their
own analyses.

| Module | What it does | Needs |
| --- | --- | --- |
| `convert.session` | Converts a DICOM directory with dcm2niix and files each series under a readable name | `[convert]` |
| `convert.command` | The import command, which each project runs under its own name | `[convert]` |
| `convert.flags`, `convert.naming`, `convert.filing` | The dcm2niix flags and file names an import uses, with no files or processes, so a browser page can follow them | |
| `nifti` | Decodes NIfTI bytes | `[nifti]` |
| `page.naming`, `page.series`, `page.bridge` | What a browser page's Python worker calls: file names from bytes, one series run with its failure as a value, and strict JSON out | |
| `page.inspection` | What a page needs to look at an analyzed series: the last analyses kept, and images as base64 | `[nifti]`, for NumPy |
| `marks` | Burns the mark into simulated images that shows they are not scans, finds it, and gives the mask of the good data | `[marks]`, for NumPy |
| `documents` | Strict JSON text, the same from a command and a page | |
| `versions` | The installed version of a distribution | |
| `sidecar`, `fields`, `paths` | Parses a BIDS sidecar, reads its fields as the types they should have, and finds the one beside a NIfTI | |
| `rename` | Writes a file or moves a directory into place, all or nothing | |
| `path_arguments`, `diagnostics` | What a command line needs: wildcards, checks on its outputs, and warnings printed with the scan's name | |
| `exceptions`, `warn` | The error classes both projects build on, and warnings that name the caller's line | |
| `testing` | A stub dcm2niix for tests | |

The base install needs only the Python standard library.

```python
from mrqa_scan_kit.convert.session import import_dicom

result = import_dicom("dicom/", "nifti/")
for series in result.series:
    print(series.path)
```

## Marks on simulated images

The simulators burn two AprilTags (family 36h11, ids 583 and 586) into the top
left and bottom right corners of every image they write, so that it cannot pass
for a scan. A tag is 10 x 10 pixels in a 64 x 64 image and 20 x 20 in a
256 x 256 one. The other two corners stay clean, for measures that sample noise
there.

```python
from mrqa_scan_kit.marks import burn_in, find_marks

burn_in(images)  # in place; (..., rows, columns) as displayed
marks = find_marks(images)  # None where no tag is found
if marks is not None:
    background = images[..., marks.good]
```

`find_marks` needs one tag. It copes with flips, quarter turns, noise, rescaled
intensities, cropping and enlargement by a whole number. It does not cope with
other resampling, or with tags that were painted over, so None does not prove
that a scan is real.

Every error is a `mrqa_scan_kit.exceptions.MrQaError`. Each project derives its
own errors from it, so catching `MrQaError` catches anything either raises.
