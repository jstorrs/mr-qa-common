"""The error classes fmri-qa and acr-mr-qa share.

`MrQaError` is the error contract for both: each project derives its own errors
from it, so catching it catches anything they or this package raise. Each
subclass also inherits the natural stdlib type (`ValueError`, `RuntimeError`),
so code that already catches that keeps working.
"""

from collections.abc import Sequence
from typing import Literal

__all__ = [
    "ConversionError",
    "ConversionStage",
    "InvalidChoiceError",
    "InvalidScanError",
    "MrQaError",
    "NameCollisionError",
]

# The step of an import that can refuse.
ConversionStage = Literal["dcm2niix", "source", "destination"]


class MrQaError(Exception):
    """Base exception; catch it to catch any error the QA packages raise."""


class InvalidChoiceError(MrQaError, ValueError):
    """A parameter was given a value outside its permitted set.

    Carries the offending `name`/`value` and the permitted `choices` so a caller
    can react programmatically, not only print.
    """

    def __init__(self, name: str, value: object, choices: Sequence[object]) -> None:
        super().__init__(f"unknown {name} {value!r}; choose from {tuple(choices)}")
        self.name = name
        self.value = value
        self.choices = tuple(choices)


class InvalidScanError(MrQaError, ValueError):
    """A scan or analysis parameter cannot be analyzed.

    `field` identifies the invalid input, `value` preserves the value a caller
    may want to inspect, and `reason` states the violated contract.
    """

    def __init__(self, field: str, value: object, reason: str) -> None:
        super().__init__(f"invalid {field} {value!r}: {reason}")
        self.field = field
        self.value = value
        self.reason = reason


class ConversionError(MrQaError, RuntimeError):
    """A DICOM directory could not be converted into QA-ready NIfTI.

    Raised by `convert` for every way an import can refuse: no dcm2niix to run,
    a source that is not a readable directory, a converter that exited non-zero,
    or a destination already holding files the import would overwrite. Also a
    `RuntimeError`, because the failure is in the environment or the external
    tool, not in an argument's value, so `ValueError` would be wrong.

    `stage` names the step that refused, one of `ConversionStage`, and `reason`
    states what was wrong, so a caller can branch on the stage instead of
    matching the message.
    """

    def __init__(self, stage: ConversionStage, reason: str) -> None:
        super().__init__(f"{stage}: {reason}")
        self.stage = stage
        self.reason = reason


class NameCollisionError(MrQaError, ValueError):
    """Two files would be filed under one name.

    The browser has no filesystem to refuse the second write, so naming refuses
    up front. `collisions` maps each contested filed name to the input names
    that would have received it.
    """

    def __init__(self, collisions: dict[str, tuple[str, ...]]) -> None:
        self.collisions = collisions
        detail = "; ".join(
            f"{filed!r} <- {', '.join(sources)}"
            for filed, sources in sorted(collisions.items())
        )
        super().__init__(f"files would be filed under the same name: {detail}")
