"""Warnings as a command prints them: on stderr, naming the scan at fault."""

import sys
import warnings
from collections.abc import Iterator
from contextlib import contextmanager

__all__ = ["attributed_warnings"]


@contextmanager
def attributed_warnings(subject: str) -> Iterator[None]:
    """Capture warnings raised in the block and print them naming `subject`.

    Python's default format names a source line, which for the QA packages'
    warnings is the command's own frame and says nothing about the data. In a
    batch, an operator needs the scan that provoked the warning.

    They are printed on every exit, so a block that fails still reports the
    warnings it raised. A handler inside the block prints its own error first.
    """
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            yield
        finally:
            for entry in caught:
                print(f"{subject}: warning: {entry.message}", file=sys.stderr)
