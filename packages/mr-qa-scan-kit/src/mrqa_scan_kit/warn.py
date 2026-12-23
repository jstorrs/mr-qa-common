"""One `warn` for the QA packages, attributed to the caller's own code.

A warning is only useful if it names a line the user can change. A fixed frame
offset can't do that, because the same helper is reached through different entry
points. Instead this skips every frame whose file lives in this package or in
either project's core or io package, so the warning points at the first frame
outside them, however deep the call. The projects are named only as strings:
this package never imports them.
"""

import os
import sys
import warnings
from pathlib import Path

__all__ = ["warn"]

# The packages whose frames a warning skips. Looked up at call time, since any
# of them may be imported after this module, or not at all.
_SKIPPED_PACKAGES = ("mrqa_scan_kit", "acrqa", "acrqa_io", "fmriqa", "fmriqa_io")


def _skipped_prefixes() -> tuple[str, ...]:
    """Return the directory of each loaded package in `_SKIPPED_PACKAGES`."""
    # The trailing separator keeps `acrqa` from also matching `acrqa_cli` and
    # `acrqa_report` in site-packages, whose frames are the caller's.
    return tuple(
        str(Path(module.__file__).parent) + os.sep
        for name in _SKIPPED_PACKAGES
        if (module := sys.modules.get(name)) is not None and module.__file__
    )


def warn(message: str) -> None:
    """Issue `message` as a `UserWarning`, reported at the caller's code."""
    warnings.warn(message, UserWarning, skip_file_prefixes=_skipped_prefixes())
