"""Strict JSON text, the same bytes from a command and from a browser page.

`allow_nan=False` makes a stray NaN a raised `ValueError` instead of a document
a browser's `JSON.parse` rejects.
"""

import json
from collections.abc import Mapping

__all__ = ["document_text", "strict_json"]


def strict_json(value: object) -> str:
    """Return `value` as compact JSON; a non-finite float is a `ValueError`."""
    return json.dumps(value, allow_nan=False)


def document_text(document: Mapping[str, object]) -> str:
    """Return a record document as the text a command's `--json` writes.

    The text is indented two spaces and ends with one newline. The command line
    and the page both serialize through this function, so their output is the
    same bytes.

    Raises
    ------
    ValueError
        If the document holds a non-finite float, which strict JSON cannot
        represent.
    """
    return json.dumps(document, indent=2, allow_nan=False) + "\n"
