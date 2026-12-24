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

## Head coils

`mrqa_phantom_kit.coil` computes the shading of 8, 32 and 64 channel head coils
from the field of their elements. `receive_sensitivity` gives it for one slice,
and `correction_gain` removes all or part of it, as a scanner's intensity
correction does.

```python
from mrqa_phantom_kit.coil import correction_gain, receive_sensitivity
from mrqa_phantom_kit.kspace import measure

region = Disk(center_mm=(0.0, 0.0), radius_mm=80.0)
sensitivity = receive_sensitivity("32-channel", grid, region)
shaded = np.abs(reconstruct(measure([disk], sensitivity) + noise, grid))
corrected = shaded * correction_gain(sensitivity, region, 100.0)
```

The coils stand for their kind and copy no manufacturer's. Signal relative to
the middle, in the central slice:

| Coil | 50 mm out | 87.5 mm out | 95 mm out |
| --- | --- | --- | --- |
| 8-channel | 1.3 | 2.1 | 2.4 |
| 32-channel | 1.5 | 3.2 | 4.0 |
| 64-channel | 1.5 | 3.9 | 5.1 |

The [module](src/mrqa_phantom_kit/coil.py) lists their dimensions, sources and
what is not modeled.

It needs numpy and scipy and reads no files, so it runs under Pyodide. Each
project keeps its own phantom, made of these shapes.
