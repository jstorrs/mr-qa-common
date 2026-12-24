"""What a page needs to look at an analyzed series: its analysis again, and pixels.

A report and a record are for saving. An inspection is for looking at, so it is
never saved. A browser asks for one after the series was analyzed, and again when
the user comes back to it. `RecentAnalyses` keeps the last few analyses, by the
bytes they came from, so that most requests analyze nothing.
"""

import base64
import hashlib
from collections import OrderedDict
from collections.abc import Callable

import numpy as np
import numpy.typing as npt

from .series import SeriesFailure

__all__ = ["RecentAnalyses", "digest", "encode_images"]


def digest(nifti: bytes, sidecar: bytes | None) -> bytes:
    """Return a key for a series' bytes. No sidecar differs from an empty one."""
    found = hashlib.sha256(hashlib.sha256(nifti).digest())
    if sidecar is not None:
        found.update(hashlib.sha256(sidecar).digest())
    return found.digest()


class RecentAnalyses[Analysis]:
    """The last analyses made, by `digest`, up to `limit` of them."""

    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._kept: OrderedDict[bytes, Analysis] = OrderedDict()

    def put(self, key: bytes, analysis: Analysis) -> None:
        """Keep `analysis`, dropping the one used longest ago when full."""
        self._kept[key] = analysis
        self._kept.move_to_end(key)
        while len(self._kept) > self._limit:
            self._kept.popitem(last=False)

    def get(self, key: bytes) -> Analysis | None:
        """Return the analysis kept under `key`, or None."""
        found = self._kept.get(key)
        if found is not None:
            self._kept.move_to_end(key)
        return found

    def get_or_make(
        self, key: bytes, make: Callable[[], object]
    ) -> Analysis | SeriesFailure:
        """Return the analysis kept under `key`, or have `make` make it again.

        `make` analyzes the series and calls `put`. When it returns a
        `SeriesFailure`, so does this.

        Raises
        ------
        RuntimeError
            If `make` neither failed nor kept its analysis.
        """
        if (found := self.get(key)) is not None:
            return found
        made = make()
        if isinstance(made, SeriesFailure):
            return made
        if (found := self.get(key)) is None:
            raise RuntimeError("the analysis just made was not kept")
        return found


def encode_images(images: npt.NDArray[np.floating]) -> dict[str, object]:
    """Encode (image, row, column) as base64 of little-endian uint16.

    `scale` in the answer is the steps to one unit: the brightest value takes the
    whole range. Negative values become 0.
    """
    top = float(images.max())
    scale = 65535 / top if top > 0 else 1.0
    pixels = np.round(np.clip(images, 0, None) * scale).astype("<u2")
    count, rows, columns = images.shape
    return {
        "count": count,
        "rows": rows,
        "columns": columns,
        "scale": scale,
        "pixels": base64.b64encode(pixels.tobytes()).decode("ascii"),
    }
