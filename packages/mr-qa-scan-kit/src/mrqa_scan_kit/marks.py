"""The mark burned into every simulated image, so it cannot pass for a scan.

A simulated image carries a checkerboard frame, two cells thick, along its
border and an AprilTag (family 36h11) inside each corner. Nothing in MRI looks
like either, the phantom does not reach them, and a tag cannot turn up by
chance. Cells are 1 pixel in a 64 x 64 image and 2 in a 256 x 256 one.

`burn_in` draws the mark, and `find_marks` finds it from the pixels alone. What
it returns has the mask of the good data, so an analysis can leave the mark out:

```python
burn_in(images)  # (..., rows, columns), as displayed
marks = find_marks(images)
if marks is not None:
    background = images[..., marks.good]
```

The tags are found one by one, wherever they are, so a mark survives rescaled
intensities, noise, flips, quarter turns, enlargement by a whole number, and
cropping that leaves a tag. Someone who paints over all four tags removes it:
this makes misuse deliberate, not impossible. Needs NumPy, the `marks` extra.
"""

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

__all__ = ["Marks", "Tag", "burn_in", "find_marks", "mark_layout"]

type BoolArray = npt.NDArray[np.bool_]
type FloatArray = npt.NDArray[np.float64]

#: The last four tags of the AprilTag family 36h11 by id, one to a corner: top
#: left, top right, bottom left and bottom right. One text per row of data
#: cells; 1 is white. Any AprilTag reader can read them from an enlarged image.
_CODES: dict[int, tuple[str, ...]] = {
    583: ("010100", "010010", "001101", "011110", "001011", "001100"),
    584: ("011101", "000100", "000001", "111100", "010011", "111110"),
    585: ("110111", "110001", "011000", "001001", "101000", "100100"),
    586: ("110011", "101101", "001001", "111101", "110000", "010111"),
}
# A tag is 6 x 6 data cells in a black ring in a white ring, each a cell wide.
_DATA, _BLACK, _TAG = 6, 8, 10
#: The frame's thickness, in cells.
_FRAME = 2
#: The image size, in pixels, that a cell grows by one pixel for.
_PIXELS_PER_CELL = 128
#: The largest cells looked for, in pixels: a 256 x 256 image enlarged 4 times.
_LARGEST_CELL = 8
# How closely a tag's two rings must match, as a correlation, and how many of
# its 36 data cells may be misread. Tags of the family differ in 11 or more.
_LEAST_CORRELATION = 0.8
_MOST_MISREAD = 3
#: The percentile of an image that white is drawn at: the phantom's own signal,
#: so that the mark does not change how the image is windowed.
_WHITE_PERCENTILE = 99


def _bits(code: tuple[str, ...]) -> BoolArray:
    return np.array([[cell == "1" for cell in row] for row in code])


@dataclass(frozen=True, slots=True)
class Tag:
    """One tag found in an image: its id, first row and column, and cell size."""

    id: int
    row: int
    column: int
    cell: int

    @property
    def size(self) -> int:
        """The side of the tag, with its white ring, in pixels."""
        return _TAG * self.cell


@dataclass(frozen=True, slots=True, eq=False)
class Marks:
    """The mark found in an image: its tags, and the pixels it covers."""

    tags: tuple[Tag, ...]
    mask: BoolArray  # (rows, columns), True where the mark is

    @property
    def good(self) -> BoolArray:
        """The mask of the good data, True where the mark is not."""
        return ~self.mask


def _cell(shape: tuple[int, int]) -> int:
    return max(1, round(min(shape) / _PIXELS_PER_CELL))


def mark_layout(shape: tuple[int, int]) -> tuple[BoolArray, BoolArray]:
    """Return the pixels of a (rows, columns) image the mark covers, and its white ones.

    Raises
    ------
    ValueError
        If the image is too small to hold a tag in each corner.
    """
    cell = _cell(shape)
    margin, size = _FRAME * cell, _TAG * cell
    if min(shape) < 2 * (margin + size):
        raise ValueError(f"an image of {shape} is too small to mark as simulated")
    rows, columns = shape
    checks = np.add.outer(np.arange(rows) // cell, np.arange(columns) // cell) % 2 == 0
    mask = np.ones(shape, dtype=bool)
    mask[margin:-margin, margin:-margin] = False
    white = mask & checks
    corners = [
        (row, column)
        for row in (margin, rows - margin - size)
        for column in (margin, columns - margin - size)
    ]
    for (row, column), code in zip(corners, _CODES.values(), strict=True):
        tag = np.pad(np.pad(_bits(code), 1), 1, constant_values=True)
        box = slice(row, row + size), slice(column, column + size)
        mask[box] = True
        white[box] = np.kron(tag, np.ones((cell, cell), dtype=bool))
    return mask, white


def burn_in(images: npt.NDArray[np.integer] | npt.NDArray[np.floating]) -> None:
    """Draw the mark over `images`, in place.

    Parameters
    ----------
    images : ndarray
        (..., rows, columns), as displayed, so that the tags read the right way
        round. A view of an array in another order works. Every image gets the
        same mark: black is 0, and white is about the brightest signal of the
        last volume.

    Raises
    ------
    ValueError
        If the images are too small to hold a tag in each corner.
    """
    mask, white = mark_layout((images.shape[-2], images.shape[-1]))
    last = images[(-1,) * max(images.ndim - 3, 0)]
    level = np.percentile(last, _WHITE_PERCENTILE)
    images[..., mask] = 0
    images[..., white] = np.asarray(level).astype(images.dtype)


def find_marks(images: npt.NDArray[np.generic]) -> Marks | None:
    """Return the mark burned into `images`, or None where there is none.

    Parameters
    ----------
    images : ndarray
        (..., rows, columns), or (..., columns, rows). They are averaged first,
        because every image of a simulated series has the same mark.

    Returns
    -------
    Marks or None
        The tags that were found, and the mask of them and the frame. None says
        that no tag was found, which does not prove that a scan is real.
    """
    image = np.asarray(images, dtype=np.float64)
    if image.ndim > 2:
        image = image.mean(axis=tuple(range(image.ndim - 2)))
    image = np.nan_to_num(image, nan=0.0, posinf=0.0, neginf=0.0)
    if min(image.shape) < _TAG:
        return None
    # Of order 1, so that the squares summed below keep their precision.
    image = image / (np.abs(image).max() or 1.0)
    tags = tuple(_tags(image))
    if not tags:
        return None
    mask = np.zeros(image.shape, dtype=bool)
    for tag in tags:
        mask[tag.row : tag.row + tag.size, tag.column : tag.column + tag.size] = True
        # The frame runs along the two edges that the tag is in the corner of.
        for axis, start in ((0, tag.row), (1, tag.column)):
            lines = np.moveaxis(mask, axis, 0)
            if start + tag.size / 2 < len(lines) / 2:
                lines[:start] = True
            else:
                lines[start + tag.size :] = True
    return Marks(tags, mask)


def _tags(image: FloatArray) -> list[Tag]:
    """Return the tags in `image`, of any cell size, from the top left."""
    sums, squares = _integral(image), _integral(image**2)
    candidates: list[tuple[float, Tag]] = []
    for cell in range(1, min(_LARGEST_CELL, min(image.shape) // _TAG) + 1):
        match, middle = _rings(sums, squares, cell)
        for row, column in np.argwhere(match > _LEAST_CORRELATION):
            box = image[row : row + _TAG * cell, column : column + _TAG * cell]
            cells = box.reshape(_TAG, cell, _TAG, cell).mean(axis=(1, 3))
            number = _read(cells[2:-2, 2:-2] > middle[row, column])
            if number is not None:
                tag = Tag(number, int(row), int(column), cell)
                candidates.append((float(match[row, column]), tag))
    # Large cells also match a pixel or so off, so the best of those that
    # overlap is the tag.
    found: list[Tag] = []
    for _, tag in sorted(candidates, key=lambda c: c[0], reverse=True):
        if not any(_overlap(tag, other) for other in found):
            found.append(tag)
    return sorted(found, key=lambda tag: (tag.row, tag.column))


def _overlap(a: Tag, b: Tag) -> bool:
    return all(
        start < other + b.size and other < start + a.size
        for start, other in ((a.row, b.row), (a.column, b.column))
    )


def _integral(image: FloatArray) -> FloatArray:
    return np.pad(image, ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)


def _box_sums(integral: FloatArray, size: int) -> FloatArray:
    """Return the sum of every `size` x `size` box, by its first row and column."""
    return (
        integral[size:, size:]
        - integral[:-size, size:]
        - integral[size:, :-size]
        + integral[:-size, :-size]
    )


def _rings(
    sums: FloatArray, squares: FloatArray, cell: int
) -> tuple[FloatArray, FloatArray]:
    """Correlate every position with a tag's white and black rings.

    Returns the correlation, and the level midway between black and white.
    """
    rows, columns = (n - _TAG * cell for n in sums.shape)

    def inner(integral: FloatArray, cells: int) -> FloatArray:
        inset = (_TAG - cells) // 2 * cell
        boxes = _box_sums(integral, cells * cell)
        return boxes[inset : inset + rows, inset : inset + columns]

    whole, black, data = (inner(sums, n) for n in (_TAG, _BLACK, _DATA))
    n_white, n_black = (
        (a**2 - b**2) * cell**2 for a, b in ((_TAG, _BLACK), (_BLACK, _DATA))
    )
    white_mean, black_mean = (whole - black) / n_white, (black - data) / n_black
    n = n_white + n_black
    variance = (inner(squares, _TAG) - inner(squares, _DATA)) / n - (
        (whole - data) / n
    ) ** 2
    flat = variance < 1e-12
    spread = np.sqrt(np.where(flat, 1.0, variance))
    match = (white_mean - black_mean) * np.sqrt(n_white * n_black) / n / spread
    return np.where(flat, 0.0, match), (white_mean + black_mean) / 2


def _read(bits: BoolArray) -> int | None:
    """Return the id of the tag whose data cells are `bits`, turned or mirrored."""
    for number, code in _CODES.items():
        for expected in (_bits(code), _bits(code).T):
            for turns in range(4):
                misread = np.count_nonzero(np.rot90(expected, turns) != bits)
                if misread <= _MOST_MISREAD:
                    return number
    return None
