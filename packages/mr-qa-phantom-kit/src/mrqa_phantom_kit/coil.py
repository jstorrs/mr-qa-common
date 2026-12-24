r"""The receive shading of head coils, for the k-space simulator.

An array coil is brightest near its elements, and the more and smaller the
elements, the steeper the fall toward the middle of the head. This module
computes that shading from the elements themselves. Each is a wire loop, whose
receive sensitivity is the transverse part of the field it would make carrying
a unit current (reciprocity, Biot-Savart). The channels are combined by root
sum of squares,

.. math:: S(r) = \sqrt{\sum_c B_{x,c}(r)^2 + B_{y,c}(r)^2},

and the result is scaled to 1 at the coil's center.

`receive_sensitivity` gives the shading across a slice as a
`mrqa_phantom_kit.kspace.Sensitivity`, so `kspace.measure` applies it exactly.
`correction_gain` undoes it on the image, as the scanner's own intensity
correction does (Siemens' Prescan Normalize, GE's PURE, Philips' CLEAR).

Noise stays one complex channel of the same strength everywhere, as in an array
image combined with weights normalized for uniform noise. A correction then
scales signal and noise alike, so the noise becomes uneven where the signal
becomes even.

The coils
---------
No manufacturer's coil is reproduced. The 32 and 64 channel coils follow the
research arrays of Wiggins et al. [1]_ and Keil et al. [2]_: overlapped circular
loops of 90 and 63 mm (between the sizes those arrays used on their hexagonal
and pentagonal tiles) spread evenly over one helmet, a cylinder closed by a
dome. The 8 channel coil is a ring of long loops, open at both ends, with
assumed dimensions. All have a 125 mm radius, wider than the
published helmets, to admit a 190 mm phantom and its shell.

Not modeled: loading and the wavelength inside the phantom, coupling between
the elements, the noise correlation between channels, and the uneven transmit
field.

Coordinates are (x, y, z) in mm from the coil's center, with x toward the
patient's left, y posterior and z superior, toward the dome.

References
----------
.. [1] G. C. Wiggins et al., "32-channel 3 Tesla receive-only phased-array head
   coil with soccer-ball element geometry," Magn. Reson. Med. 56:216-223, 2006.
   doi:10.1002/mrm.20925
.. [2] B. Keil et al., "A 64-channel 3T array coil for accelerated brain MRI,"
   Magn. Reson. Med. 70:248-258, 2013. doi:10.1002/mrm.24427
"""

import math
from functools import cache
from typing import Literal, assert_never, get_args

import numpy as np
import numpy.typing as npt

from .kspace import Disk, Grid, Rect, Sensitivity

__all__ = [
    "HEAD_COILS",
    "HeadCoil",
    "coil_sensitivity",
    "correction_gain",
    "receive_sensitivity",
]

_Float = npt.NDArray[np.float64]

#: ``uniform`` is an ideal volume coil. The others are arrays, by channel count.
HeadCoil = Literal["uniform", "8-channel", "32-channel", "64-channel"]
HEAD_COILS: tuple[HeadCoil, ...] = get_args(HeadCoil)

#: Radius of the cylinder and of the dome that closes the helmet.
_RADIUS_MM = 125.0
#: Where the helmet's cylinder begins, and where its dome does.
_HELMET_Z_MM = (-60.0, 30.0)
#: Width and length of the 8 channel coil's loops, which overlap their neighbors.
_LONG_LOOP_MM = (110.0, 200.0)
#: Straight wires a circular loop is made of.
_LOOP_SIDES = 16
#: Shortest period of the sinusoids fitted to a coil, and the spacing of the
#: points they are fitted at. Together they keep the fit within about 1%.
_SHORTEST_PERIOD_MM = 72.0
_FIT_SPACING_MM = 8.0


def _facing(azimuth: float) -> tuple[_Float, _Float]:
    """Return the outward and the tangential unit vectors at an azimuth."""
    cos, sin = math.cos(azimuth), math.sin(azimuth)
    return np.array([cos, sin, 0.0]), np.array([-sin, cos, 0.0])


def _helmet(channels: int, diameter_mm: float) -> _Float:
    """Return circular loops spread evenly over the helmet, (loop, corner, xyz)."""
    low, dome = _HELMET_Z_MM
    turns = 2 * np.pi * np.arange(_LOOP_SIDES) / _LOOP_SIDES
    cos, sin = np.cos(turns)[:, None], np.sin(turns)[:, None]
    # A sphere's area, like its cylinder's, is even in z, so even steps of z
    # and golden-angle steps of azimuth cover both evenly.
    heights = low + (dome + _RADIUS_MM - low) * (np.arange(channels) + 0.5) / channels
    loops = []
    for index, z in enumerate(heights):
        out, across = _facing(index * math.pi * (3 - math.sqrt(5)))
        rise = max(float(z) - dome, 0.0) / _RADIUS_MM
        normal = math.sqrt(1 - rise**2) * out + np.array([0.0, 0.0, rise])
        center = _RADIUS_MM * normal + np.array([0.0, 0.0, min(float(z), dome)])
        along = np.cross(normal, across)
        loops.append(center + diameter_mm / 2 * (cos * across + sin * along))
    return np.array(loops)


def _ring(channels: int) -> _Float:
    """Return rectangular loops around the cylinder, (loop, corner, xyz)."""
    width, length = _LONG_LOOP_MM
    corners = ((-1, -1), (1, -1), (1, 1), (-1, 1))
    loops = []
    for index in range(channels):
        out, across = _facing(2 * math.pi * (index + 0.5) / channels)
        up = np.array([0.0, 0.0, 1.0])
        loops.append(
            [
                _RADIUS_MM * out + a * width / 2 * across + b * length / 2 * up
                for a, b in corners
            ]
        )
    return np.array(loops)


@cache
def _loops(coil: HeadCoil) -> _Float:
    """Return an array coil's elements as closed polygons, (loop, corner, xyz)."""
    match coil:
        case "8-channel":
            return _ring(8)
        case "32-channel":
            return _helmet(32, 90.0)
        case "64-channel":
            return _helmet(64, 63.0)
        case "uniform":
            raise ValueError("a uniform coil has no elements")
        case _:
            assert_never(coil)


def _root_sum_of_squares(loops: _Float, points_mm: _Float) -> _Float:
    """Return the combined transverse field of `loops` at (n, 3) points, unscaled."""
    start = loops[:, :, None] - points_mm
    end = np.roll(loops, -1, axis=1)[:, :, None] - points_mm
    a, b = np.linalg.norm(start, axis=-1), np.linalg.norm(end, axis=-1)
    dot = (start * end).sum(axis=-1)
    # The field of a straight wire from `start` to `end`, up to a constant.
    share = (a + b) / (a * b * (a * b + dot))
    bx = (start[..., 1] * end[..., 2] - start[..., 2] * end[..., 1]) * share
    by = (start[..., 2] * end[..., 0] - start[..., 0] * end[..., 2]) * share
    power = bx.sum(axis=1) ** 2 + by.sum(axis=1) ** 2
    return np.asarray(np.sqrt(power.sum(axis=0)), dtype=np.float64)


def coil_sensitivity(coil: HeadCoil, points_mm: _Float) -> _Float:
    """Return a coil's combined sensitivity, relative to that at its center.

    Parameters
    ----------
    coil : str
        One of `HEAD_COILS`.
    points_mm : (n, 3) ndarray of float64
        Positions (x, y, z) from the coil's center, inside the coil.

    Returns
    -------
    (n,) ndarray of float64
        Dimensionless, and positive.
    """
    if coil == "uniform":
        return np.ones(len(points_mm), dtype=np.float64)
    loops = _loops(coil)
    center = _root_sum_of_squares(loops, np.zeros((1, 3)))
    return np.asarray(_root_sum_of_squares(loops, points_mm) / center)


def _half_mm(region: Disk | Rect) -> tuple[float, float]:
    """Return how far a region reaches from its center along (y, x), in mm."""
    if isinstance(region, Rect):
        return region.half_mm
    return region.radius_mm, region.radius_mm


def _fit_points(region: Disk | Rect) -> tuple[_Float, _Float]:
    """Return points (y, x) that cover a region to its edge, from its center."""
    y, x = (
        np.linspace(-half, half, 2 * math.ceil(half / _FIT_SPACING_MM) + 1)
        for half in _half_mm(region)
    )
    yy, xx = (axis.ravel() for axis in np.meshgrid(y, x, indexing="ij"))
    if isinstance(region, Rect):
        return yy, xx
    inside = np.hypot(yy, xx) <= region.radius_mm - _FIT_SPACING_MM / 2
    turns = np.linspace(
        0, 2 * np.pi, math.ceil(2 * np.pi * region.radius_mm / _FIT_SPACING_MM) + 3
    )[:-1]
    return (
        np.concatenate([yy[inside], region.radius_mm * np.sin(turns)]),
        np.concatenate([xx[inside], region.radius_mm * np.cos(turns)]),
    )


def receive_sensitivity(
    coil: HeadCoil,
    grid: Grid,
    region: Disk | Rect,
    *,
    origin_mm: tuple[float, float, float] = (0.0, 0.0, 0.0),
    down: tuple[float, float, float] = (0.0, 1.0, 0.0),
    right: tuple[float, float, float] = (1.0, 0.0, 0.0),
) -> Sensitivity:
    """Return a coil's sensitivity across one slice, as `kspace.measure` takes it.

    The sinusoids are fitted inside `region` only and mean nothing outside it,
    so it must hold the whole object.

    Parameters
    ----------
    coil : str
        One of `HEAD_COILS`.
    grid : Grid
        The sampling grid.
    region : Disk or Rect
        Where the object is, on the grid.
    origin_mm : (float, float, float)
        Where the region's center lies in the coil, as (x, y, z).
    down, right : (float, float, float)
        Unit vectors of increasing row and increasing column, as (x, y, z). The
        default is an axial slice as displayed.

    Returns
    -------
    Sensitivity
        Relative to the sensitivity at the coil's center.
    """
    if coil == "uniform":
        return Sensitivity.uniform(grid)
    y, x = _fit_points(region)
    points = np.array(origin_mm) + np.outer(y, down) + np.outer(x, right)
    wanted = coil_sensitivity(coil, points)

    def waves(at_mm: _Float, fov_mm: float) -> npt.NDArray[np.complex128]:
        # The highest harmonic of the 1/(2·FOV) grid the coil's detail needs.
        highest = math.ceil(2 * fov_mm / _SHORTEST_PERIOD_MM)
        orders = np.arange(-highest, highest + 1)
        return np.asarray(np.exp(1j * np.pi * np.outer(at_mm, orders) / fov_mm))

    cy, cx = region.center_mm
    ey, ex = waves(y + cy, grid.fov_mm[0]), waves(x + cx, grid.fov_mm[1])
    basis = (ey[:, :, None] * ex[:, None, :]).reshape(len(y), -1)
    # The region is smaller than the period, so many sums of sinusoids fit it.
    # The cutoff picks one with small coefficients.
    coefficients = np.linalg.lstsq(basis, wanted.astype(np.complex128), rcond=1e-6)[0]
    return Sensitivity(grid, coefficients.reshape(ey.shape[1], ex.shape[1]))


def correction_gain(
    sensitivity: Sensitivity, region: Disk | Rect, correction_pct: float
) -> _Float:
    """Return the image gain that removes a coil's shading.

    Parameters
    ----------
    sensitivity : Sensitivity
        From `receive_sensitivity`, with the same `region`.
    region : Disk or Rect
        Where the object is. A pixel outside it takes the gain of the nearest
        one along the line to the center, for a disk, or on the edge, for a
        rectangle.
    correction_pct : float
        How much of the shading to remove, from 0 (none, a gain of 1) to 100.
        In between, the shading left is the coil's to the power
        ``1 - correction_pct / 100``.

    Returns
    -------
    (Ny, Nx) ndarray of float64
        Multiply the magnitude image by it.

    Raises
    ------
    ValueError
        If `correction_pct` is not from 0 to 100.
    """
    if not 0 <= correction_pct <= 100:
        raise ValueError(f"correction_pct must be from 0 to 100, got {correction_pct}")
    grid = sensitivity.grid
    y, x = grid.positions_mm()
    cy, cx = region.center_mm
    yy, xx = np.meshgrid(y - cy, x - cx, indexing="ij")
    if isinstance(region, Rect):
        yy = np.clip(yy, -region.half_mm[0], region.half_mm[0])
        xx = np.clip(xx, -region.half_mm[1], region.half_mm[1])
    else:
        inward = region.radius_mm / np.maximum(np.hypot(yy, xx), region.radius_mm)
        yy, xx = yy * inward, xx * inward
    # Look the clamped positions up on the grid, to within half a pixel.
    rows, columns = (
        np.clip(np.rint(at / pixel).astype(np.intp) + n // 2, 0, n - 1)
        for at, pixel, n in zip(
            (yy + cy, xx + cx), grid.pixel_mm, grid.matrix, strict=True
        )
    )
    shading = np.abs(sensitivity.evaluate(y, x))[rows, columns]
    return np.asarray(shading ** (-correction_pct / 100), dtype=np.float64)
