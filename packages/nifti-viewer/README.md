# NIfTI viewer

View a local `.nii` or `.nii.gz` file in a browser with WebGL2. The ES module
includes NiiVue, its styles, 4D playback, windowing and temporary measurements.
It works independently of Python and any application framework.

## Install in another project

Each version is a tarball on this repository's
[releases](https://github.com/jstorrs/mr-qa-common/releases):

```console
$ npm install https://github.com/jstorrs/mr-qa-common/releases/download/nifti-viewer-0.1.0/qa-shell-nifti-viewer-0.1.0.tgz
```

```ts
import { mountViewer, openViewer, type ViewerHandle } from '@qa-shell/nifti-viewer';

let current: ViewerHandle | undefined;

function show(file: File, container: HTMLElement, modal: boolean) {
  current?.destroy();
  current = modal ? openViewer(file) : mountViewer(container, file);
}
```

For plain HTML, serve this directory over HTTP and open `example.html`.
It imports `./dist/index.js` directly. You can also copy that file, LICENSE
and THIRD_PARTY_NOTICES.md to your application. No separate stylesheet,
CDN or external assets are needed. Build from source with
`npm ci` and `npm run build` in the repository root using Node 22.12+.

## API

- `mountViewer(container, file, options?)` appends a viewer inside a connected
  element. Give the container a height, for example `height: 75vh`. Multiple
  viewers can coexist. Each uses its own shadow root and WebGL context.
- `openViewer(file, options?)` opens a modal dialog in the current document.
  Escape or **Close** dismisses it.
- Both accept `{ title?: string, synthetic?: boolean }`. The title defaults
  to the file name. Set `synthetic: true` to label generated data.
- The returned handle has a `ready` promise that resolves after loading or
  rejects on failure. The viewer also displays loading errors. Await `closed`
  for cleanup completion. Call `destroy()` before replacing the viewer or
  removing its container, including during loading. Repeated calls are safe.

The **View** selector offers **Axial**, **Sagittal**, **Coronal** and **MPR**
(linked multiplanar views). Opening an image and choosing **Reset view** use
the plane corresponding to the NIfTI slice axis. The viewer uses the slice
dimension in `dim_info` when present and otherwise assumes the third file
axis. It follows NiiVue's anatomical axis mapping for oblique stacks. Without
a declared sform or qform it opens in MPR. If a volume was reoriented before
saving, the stored slice plane may differ from the acquisition plane.

Opening an image, resetting the view and clicking in MPR place the crosshair
at a voxel center. On an axis with an even number of slices, the initial
view uses the higher of the two middle voxel indices. Measurements use
the same plane you see.

The viewer reads dimensions and spacing from the image. It displays known
spatial units in millimeters and labels unknown units as header units.
Measurements last only for the current viewer. Viewing uses local memory and
does not upload or change the file. Large 4D files can exceed browser or GPU
limits. Use for inspection only.

## Caliper

Draw across a bright object or a dark insert with both ends outside it.
Set **Average width** to average a strip across the line before measuring.
At **50%**, **Zero** measures half the sustained peak signal. **Profile low**
measures halfway between the sustained low and high signals. For example,
if the signal rises from 20 to 100, these settings give thresholds of 50
and 60 respectively.

The caliper estimates both levels from a moving median spanning about six
voxels along the line, limited to half the line length on short profiles.
On lines longer than 4,096 voxels it adjusts the window for the lower
sampling density and rounds the radius up to a whole sample. This
reduces the influence of isolated spikes but can underestimate a narrow peak.
The plot and the first crossing from each end use the original strip profile.
Keep unrelated features outside the line and leave several voxels of
background at both ends when using **Profile low**.
