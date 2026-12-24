"""The mark on simulated images: where it goes, and what still finds it."""

from collections.abc import Callable

import numpy as np
import numpy.typing as npt
import pytest
from mrqa_scan_kit.marks import burn_in, find_marks, mark_layout

type Image = npt.NDArray[np.float64]


def _phantom(size: int, *, noise: float = 5.0) -> Image:
    """Return a noisy disk that fills 80% of the field of view."""
    rng = np.random.default_rng(size)
    axis = np.arange(size) - (size - 1) / 2
    disk = np.hypot(*np.meshgrid(axis, axis)) < 0.4 * size
    return np.hypot(
        1000.0 * disk + rng.normal(0, noise, disk.shape),
        rng.normal(0, noise, disk.shape),
    )


def _marked(size: int) -> Image:
    image = _phantom(size)
    burn_in(image)
    return image


@pytest.mark.parametrize(
    ("size", "cell"), [(64, 1), (128, 1), (192, 2), (256, 2), (512, 4)]
)
def test_the_mark_scales_with_the_image_and_leaves_the_phantom_alone(
    size: int, cell: int
) -> None:
    plain, image = _phantom(size), _marked(size)
    marks = find_marks(image)
    assert marks is not None
    assert [tag.id for tag in marks.tags] == [583, 586]
    assert {tag.cell for tag in marks.tags} == {cell}
    np.testing.assert_array_equal(marks.mask, mark_layout(image.shape)[0])
    np.testing.assert_array_equal(image[marks.good], plain[marks.good])
    assert not (marks.mask & (plain > 500)).any()


def test_two_opposite_corners_and_the_edges_between_are_left_alone() -> None:
    mask, _ = mark_layout((64, 64))
    assert mask[:10, :10].all()
    assert mask[-10:, -10:].all()
    assert np.count_nonzero(mask) == 200


def test_every_image_of_an_integer_series_is_marked_through_a_view() -> None:
    series = np.stack([_phantom(64).astype(np.uint16)] * 6).reshape(2, 3, 64, 64)
    stored = series.transpose(3, 2, 1, 0).copy()  # (x, y, z, t)
    burn_in(stored.transpose(3, 2, 1, 0)[:, :, ::-1, :])
    mask, white = mark_layout((64, 64))
    for volume in stored.transpose(3, 2, 1, 0)[:, :, ::-1, :]:
        for image in volume:
            assert len(np.unique(image[white])) == 1
            assert not image[mask & ~white].any()
    marks = find_marks(stored.transpose(2, 3, 0, 1))
    assert marks is not None
    np.testing.assert_array_equal(marks.mask, mask[::-1].T)


def test_white_is_the_phantoms_signal_so_the_window_is_unchanged() -> None:
    image = _marked(256)
    _, white = mark_layout(image.shape)
    assert image[white][0] == pytest.approx(1000, rel=0.02)


@pytest.mark.parametrize(
    "change",
    [
        lambda image: 0.01 * image - 3,
        lambda image: image + np.random.default_rng(1).normal(0, 100, image.shape),
        lambda image: image[::-1],
        lambda image: image.T,
        np.rot90,
        lambda image: np.kron(image, np.ones((2, 2))),
    ],
    ids=["rescaled", "noisy", "flipped", "transposed", "turned", "enlarged"],
)
def test_the_mark_survives(change: Callable[[Image], Image]) -> None:
    marks = find_marks(change(_marked(128)))
    assert marks is not None
    assert len(marks.tags) == 2


def test_a_cropped_image_is_still_marked_and_its_mask_covers_what_is_left() -> None:
    image = _marked(256)[:200, :253]  # cuts off the lower tag
    marks = find_marks(image)
    assert marks is not None
    assert [tag.id for tag in marks.tags] == [583]
    whole = mark_layout((256, 256))[0]
    np.testing.assert_array_equal(marks.mask, whole[:200, :253])


@pytest.mark.parametrize(("size", "cut"), [(64, 1), (256, 1), (256, 2)])
def test_trimming_the_white_ring_off_every_edge_does_not_hide_the_mark(
    size: int, cut: int
) -> None:
    marks = find_marks(_marked(size)[cut:-cut, cut:-cut])
    assert marks is not None
    assert [tag.id for tag in marks.tags] == [583, 586]
    whole = mark_layout((size, size))[0]
    np.testing.assert_array_equal(marks.mask, whole[cut:-cut, cut:-cut])


@pytest.mark.parametrize("size", [8, 64, 256])
def test_an_unmarked_image_has_no_mark(size: int) -> None:
    assert find_marks(_phantom(size)) is None
    assert find_marks(np.zeros((size, size))) is None


def test_missing_values_do_not_hide_the_mark() -> None:
    image = _marked(64)
    image[30:34, 30:34] = np.nan
    assert find_marks(image) is not None


def test_an_image_too_small_for_the_mark_is_refused() -> None:
    with pytest.raises(ValueError, match="too small"):
        burn_in(np.ones((18, 64)))
