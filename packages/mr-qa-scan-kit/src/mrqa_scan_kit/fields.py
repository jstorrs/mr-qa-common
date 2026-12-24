"""Read single fields of a BIDS sidecar, each as the type it should have.

The sidecar only describes the acquisition, so a field that cannot be read is
treated like an absent one: every function here returns None for either. For a
malformed one it also warns, naming the field, because the metadata exists and
is being dropped. Coercing it instead (a string that happens to parse as a
number) would guess at what the converter meant.
"""

import math

from .types import Sidecar
from .warn import warn

__all__ = [
    "acquisition_time",
    "integer",
    "malformed",
    "number",
    "positive_integer",
    "positive_number",
    "text",
    "whole_number",
]


def malformed(key: str, value: object, expected: str) -> None:
    """Warn that a field is unusable and is being recorded as unknown."""
    warn(f"sidecar {key} {value!r} is not {expected}; recording it as unknown")


def number(sidecar: Sidecar, key: str) -> float | None:
    """Read a finite number."""
    value = sidecar.get(key)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        malformed(key, value, "a number")
        return None
    try:
        result = float(value)
    except OverflowError:  # an integer beyond the largest float
        result = math.inf
    if not math.isfinite(result):
        malformed(key, value, "a finite number")
        return None
    return result


def positive_number(sidecar: Sidecar, key: str) -> float | None:
    """Read a finite number above zero."""
    value = number(sidecar, key)
    if value is not None and value <= 0:
        malformed(key, value, "a positive number")
        return None
    return value


def integer(sidecar: Sidecar, key: str) -> int | None:
    """Read an integer."""
    value = sidecar.get(key)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        malformed(key, value, "an integer")
        return None
    return value


def positive_integer(sidecar: Sidecar, key: str) -> int | None:
    """Read an integer above zero."""
    value = integer(sidecar, key)
    if value is not None and value <= 0:
        malformed(key, value, "a positive integer")
        return None
    return value


def whole_number(sidecar: Sidecar, key: str) -> int | None:
    """Read an integer above zero, also when it is written as 256.0."""
    value = sidecar.get(key)
    if isinstance(value, float) and value.is_integer() and value > 0:
        return int(value)
    return positive_integer(sidecar, key)


def text(sidecar: Sidecar, key: str) -> str | None:
    """Read text.

    A number is kept as its text (a serial number written unquoted is still a
    serial number), and a list of strings (ImageType) is joined with
    backslashes, as DICOM writes it.
    """
    value = sidecar.get(key)
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, int | float) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, list) and all(isinstance(item, str) for item in value):
        return "\\".join(value)
    malformed(key, value, "text")
    return None


def acquisition_time(sidecar: Sidecar) -> str | None:
    """Read when the series was acquired, to the second: date, time or both.

    Siemens often anonymizes the date away, leaving only `AcquisitionTime`.
    """
    if both := sidecar.get("AcquisitionDateTime"):
        return str(both).split(".")[0].replace("T", " ")
    date, time = sidecar.get("AcquisitionDate"), sidecar.get("AcquisitionTime")
    parts = (str(date) if date else "", str(time).split(".")[0] if time else "")
    return " ".join(part for part in parts if part) or None
