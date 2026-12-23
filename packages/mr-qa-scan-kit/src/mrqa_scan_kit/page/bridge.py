"""Bytes in and strict JSON out, for the functions a page's worker calls.

Pyodide hands Python no `bytes`: the worker converts a JS `Uint8Array` with
`pyodide.toPy`, which gives a `memoryview`, and a JS object or Map of them
gives a `dict[str, memoryview]`. A project's entry points accept any `Buffer`
(so `bytes` too) and copy it with `copy_bytes`; its typed API stays on `bytes`.

JS must pass a document's text on unparsed: a JS round trip turns `2.0` into
`2`.
"""

from collections.abc import Buffer, Callable, Mapping
from dataclasses import asdict

from ..documents import document_text, strict_json
from .naming import name_outputs
from .series import SeriesFailure, SeriesReport

__all__ = [
    "copy_bytes",
    "names_json",
    "series_json",
]


def copy_bytes(value: Buffer) -> bytes:
    """Copy `value` to bytes; a non-buffer is a `TypeError`, not zero bytes."""
    if not isinstance(value, Buffer):
        raise TypeError(f"expected bytes or a memoryview, got {type(value).__name__}")
    return bytes(value)


def series_json(
    result: SeriesReport | SeriesFailure,
    document: Callable[[SeriesReport], Mapping[str, object]],
) -> str:
    """Return a series result: `{"kind": "report", ...}` or `{"kind": "failure", ...}`.

    `document` builds the `--json` document for a report. Its text is added as
    `record_document_json`, which the page saves as `<stem>.qa.json` without
    parsing it.
    """
    if isinstance(result, SeriesFailure):
        return strict_json({"kind": "failure", **asdict(result)})
    return strict_json(
        {
            "kind": "report",
            **asdict(result),
            "record_document_json": document_text(document(result)),
        }
    )


def names_json(files: Mapping[str, Buffer]) -> str:
    """Return `name_outputs` as a JSON object, old filename to new.

    Raises to JS `TypeError` for a value that is not a buffer, `ValueError`
    for a name that is not bare, and `NameCollisionError` (a `ValueError`)
    when two files would share a filed name.
    """
    return strict_json(name_outputs({k: copy_bytes(v) for k, v in files.items()}))
