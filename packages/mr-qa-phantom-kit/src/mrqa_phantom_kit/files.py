"""Simulated images as stored samples, and files as a reproducible ZIP."""

import io
import zipfile
from collections.abc import Mapping

import numpy as np
import numpy.typing as npt

__all__ = ["STORED_MAX", "stored", "zip_files"]

#: The largest stored sample. 16 bits, because an array coil makes the edge of
#: a phantom several times as bright as its middle.
STORED_MAX = 65535


def stored(images: npt.NDArray[np.floating]) -> npt.NDArray[np.uint16]:
    """Return `images` rounded and clipped to little-endian unsigned 16 bits."""
    return np.clip(np.rint(images), 0, STORED_MAX).astype("<u2")


def zip_files(files: Mapping[str, bytes], *, compress: bool) -> bytes:
    """Return a ZIP of `files` whose bytes depend only on the arguments.

    Leave `compress` off for files that are compressed already.
    """
    method = zipfile.ZIP_DEFLATED if compress else zipfile.ZIP_STORED
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", method, compresslevel=6) as archive:
        for name, content in files.items():
            # ZipInfo's own timestamp is fixed, 1980-01-01.
            archive.writestr(zipfile.ZipInfo(name), content, method)
    return buffer.getvalue()
