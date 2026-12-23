# mr-qa-phantom-kit

The analytic k-space simulator behind the synthetic phantoms of fmri-qa and
acr-mr-qa.

`mrqa_phantom_kit.kspace` evaluates the exact Fourier transform of disks,
rectangles and linear ramps on a Cartesian grid, weights it by a coil
sensitivity, adds complex k-space noise and reconstructs the image. The result
has a scanner's Gibbs ringing, partial volume and Rician background.

```python
import numpy as np

from mrqa_phantom_kit.kspace import (
    Component,
    Disk,
    Grid,
    kspace_noise,
    object_spectrum,
    reconstruct,
)

grid = Grid(matrix=(128, 128), pixel_mm=(2.0, 2.0))
disk = Component(Disk(center_mm=(0.0, 0.0), radius_mm=80.0), delta=1000.0)
spectrum = object_spectrum([disk], *grid.k())
noise = kspace_noise(grid, 5.0, np.random.default_rng(0))
image = np.abs(reconstruct(spectrum + noise, grid))
```

It needs numpy and scipy and reads no files, so it runs under Pyodide. Each
project keeps its own phantom, made of these shapes.
