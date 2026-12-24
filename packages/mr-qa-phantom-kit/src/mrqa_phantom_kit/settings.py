"""Simulation settings: checking them, reading them from JSON, and presets.

A project describes a simulation as one flat dataclass whose defaults are a
scanner in good order. These helpers check its values, read it back from the
JSON a page or a ground-truth file holds, and name ready-made variations.
"""

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass

__all__ = ["InvalidSettingError", "Preset", "check_range", "read_json", "typed_as"]


class InvalidSettingError(ValueError):
    """A simulation setting is unknown, of the wrong type or out of range.

    `name` is the setting, `value` what it was given and `expected` what it
    takes, worded to follow "must be".
    """

    def __init__(self, name: str, value: object, expected: str) -> None:
        super().__init__(f"{name} must be {expected}, got {value!r}")
        self.name = name
        self.value = value
        self.expected = expected


@dataclass(frozen=True, slots=True)
class Preset:
    """A named set of changes to a simulation's default settings."""

    key: str
    label: str
    note: str  # what it does, in a sentence
    settings: Mapping[str, float | str]


def check_range(
    name: str, value: float, low: float, high: float, *, open_low: bool = False
) -> None:
    """Raise unless `value` is within ``[low, high]``, or ``(low, high]``.

    Raises
    ------
    InvalidSettingError
        If the value is outside the range, or NaN.
    """
    # Written so that NaN fails too.
    if not (low < value <= high or (value == low and not open_low)):
        bound = "above" if open_low else "from"
        joint = "and at most" if open_low else "to"
        raise InvalidSettingError(name, value, f"{bound} {low:g} {joint} {high:g}")


def read_json(text: str) -> dict[str, object]:
    """Parse settings from the text of a JSON object.

    Raises
    ------
    InvalidSettingError
        If `text` is not JSON, or not an object.
    """
    try:
        raw: object = json.loads(text)
    except json.JSONDecodeError as error:
        raise InvalidSettingError("settings", text, "JSON") from error
    if not isinstance(raw, dict):
        raise InvalidSettingError("settings", raw, "a JSON object")
    return {str(name): value for name, value in raw.items()}


def typed_as(
    raw: Mapping[str, object], defaults: Mapping[str, object]
) -> dict[str, object]:
    """Return `raw`'s values as the types of the same settings' defaults.

    JSON has one number type, so a whole number is accepted for a float, and a
    float without a fraction for an integer.

    Raises
    ------
    InvalidSettingError
        For a name that `defaults` lacks, or a value of another type.
    """
    for name in raw:
        if name not in defaults:
            raise InvalidSettingError("settings", name, "names this version knows")
    return {name: _typed(name, value, defaults[name]) for name, value in raw.items()}


def _typed(name: str, value: object, default: object) -> object:
    if isinstance(default, str):
        if isinstance(value, str):
            return value
        raise InvalidSettingError(name, value, "text")
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise InvalidSettingError(name, value, "a number")
    if isinstance(default, int):
        if not math.isfinite(value) or value != int(value):
            raise InvalidSettingError(name, value, "a whole number")
        return int(value)
    return float(value)
