"""The head coils' shading: its size, its fit by sinusoids, and its removal."""

import math

import numpy as np
import numpy.typing as npt
import pytest
from mrqa_phantom_kit.coil import (
    HEAD_COILS,
    HeadCoil,
    coil_sensitivity,
    correction_gain,
    receive_sensitivity,
)
from mrqa_phantom_kit.kspace import Component, Disk, Grid, Rect, measure, reconstruct

_Float = npt.NDArray[np.float64]

ARRAYS: tuple[HeadCoil, ...] = ("8-channel", "32-channel", "64-channel")
GRID = Grid((128, 128), (2.0, 2.0))
PHANTOM = Disk((-1.0, -1.0), 95.0)


def _rim(coil: HeadCoil, radius_mm: float, z_mm: float = 0.0) -> _Float:
    turns = np.linspace(0, 2 * np.pi, 90, endpoint=False)
    x, y = radius_mm * np.cos(turns), radius_mm * np.sin(turns)
    return coil_sensitivity(coil, np.stack([x, y, np.full(90, z_mm)], axis=1))


def test_a_ring_of_wires_has_the_field_of_a_loop() -> None:
    from mrqa_phantom_kit.coil import _root_sum_of_squares

    # A loop of radius 40 about the x axis, seen from its axis: B is along x
    # and falls as R² / (R² + d²)^(3/2).
    turns = np.linspace(0, 2 * np.pi, 400, endpoint=False)
    loop = np.stack([0 * turns, 40 * np.cos(turns), 40 * np.sin(turns)], axis=1)
    distances = np.array([0.0, 30.0, 90.0])
    points = np.stack([distances, 0 * distances, 0 * distances], axis=1)
    field = _root_sum_of_squares(loop[None], points)
    expected = 40**2 / (40**2 + distances**2) ** 1.5
    assert field / field[0] == pytest.approx(expected / expected[0], rel=1e-3)


@pytest.mark.parametrize("coil", HEAD_COILS)
def test_sensitivity_is_one_at_the_center(coil: HeadCoil) -> None:
    assert coil_sensitivity(coil, np.zeros((1, 3))) == pytest.approx([1.0])


def test_more_channels_shade_more_steeply() -> None:
    rims = [_rim(coil, 87.5).mean() for coil in HEAD_COILS]
    assert rims[0] == 1.0
    assert rims == sorted(rims)
    assert rims[1] > 1.8
    # Keil et al. measured 1.3 times the cortical SNR of the 32 channel array
    # with 64 channels, and the same SNR at the center.
    assert rims[3] / rims[2] == pytest.approx(1.3, abs=0.15)


def test_a_helmet_is_brighter_toward_its_dome_and_a_ring_is_not() -> None:
    axis = np.array([[0.0, 0.0, -60.0], [0.0, 0.0, 60.0]])
    low, high = coil_sensitivity("32-channel", axis)
    assert high > 1.3 * low
    low, high = coil_sensitivity("8-channel", axis)
    assert high == pytest.approx(low)


@pytest.mark.parametrize("coil", ARRAYS)
@pytest.mark.parametrize("fov_mm", [220.0, 256.0, 400.0])
@pytest.mark.parametrize("z_mm", [-50.0, 0.0, 50.0])
def test_the_fit_follows_the_coil(coil: HeadCoil, fov_mm: float, z_mm: float) -> None:
    grid = Grid((128, 128), (fov_mm / 128, fov_mm / 128))
    fitted = receive_sensitivity(coil, grid, PHANTOM, origin_mm=(0.0, 0.0, z_mm))
    y, x = np.linspace(-95, 95, 58), np.linspace(-95, 95, 58)
    yy, xx = np.meshgrid(y, x, indexing="ij")
    inside = np.hypot(yy, xx) <= 95
    points = np.stack([xx, yy, np.full_like(xx, z_mm)], axis=-1)[inside]
    values = fitted.evaluate(y - 1.0, x - 1.0)[inside]
    truth = coil_sensitivity(coil, points)
    assert np.abs(values / truth - 1).max() < 0.015
    assert np.abs(values / truth - 1).mean() < 0.003


def test_a_sagittal_slice_is_laid_along_its_axes() -> None:
    region = Rect((0.0, 0.0), (74.0, 95.0))
    fitted = receive_sensitivity(
        "32-channel", GRID, region, down=(0.0, 0.0, -1.0), right=(0.0, 1.0, 0.0)
    )
    top, bottom = fitted.evaluate(np.array([-60.0, 60.0]), np.array([20.0]))[:, 0]
    truth = coil_sensitivity(
        "32-channel", np.array([[0.0, 20.0, 60.0], [0.0, 20.0, -60.0]])
    )
    assert np.abs([top, bottom]) == pytest.approx(truth, rel=0.01)


@pytest.mark.parametrize("coil", ARRAYS)
def test_correction_flattens_the_image(coil: HeadCoil) -> None:
    sensitivity = receive_sensitivity(coil, GRID, PHANTOM)
    water = [Component(PHANTOM, 1000.0)]
    image = np.abs(reconstruct(measure(water, sensitivity), GRID))
    y, x = GRID.positions_mm()
    inside = np.hypot(y[:, None] + 1, x[None, :] + 1) < 85
    assert image[inside].max() > 1.7 * image[64, 64]

    flat = image * correction_gain(sensitivity, PHANTOM, 100.0)
    uniform = receive_sensitivity("uniform", GRID, PHANTOM)
    even = np.abs(reconstruct(measure(water, uniform), GRID))
    # Both ring at the edge, a little differently.
    assert flat[inside] == pytest.approx(even[inside], rel=0.02)
    half = image * correction_gain(sensitivity, PHANTOM, 50.0)
    assert half[inside] == pytest.approx(np.sqrt(image * flat)[inside])


def test_correction_outside_the_region_holds_the_edge_gain() -> None:
    disk = correction_gain(
        receive_sensitivity("64-channel", GRID, PHANTOM), PHANTOM, 100.0
    )
    assert disk[64, 0] == pytest.approx(disk[64, 63 - 47], rel=0.05)
    box = Rect((0.0, 0.0), (60.0, 80.0))
    gain = correction_gain(receive_sensitivity("8-channel", GRID, box), box, 100.0)
    assert (gain[0] == gain[64 - 30]).all()


def test_a_uniform_coil_changes_nothing() -> None:
    sensitivity = receive_sensitivity("uniform", GRID, PHANTOM)
    assert (sensitivity.evaluate(*GRID.positions_mm()) == 1).all()
    assert (correction_gain(sensitivity, PHANTOM, 100.0) == 1).all()


@pytest.mark.parametrize("pct", [-1.0, 101.0, math.nan])
def test_an_impossible_correction_is_refused(pct: float) -> None:
    with pytest.raises(ValueError, match="correction_pct"):
        correction_gain(receive_sensitivity("uniform", GRID, PHANTOM), PHANTOM, pct)
