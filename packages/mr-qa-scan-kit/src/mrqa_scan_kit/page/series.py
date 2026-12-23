"""Decode, analyze and render one series, with a failure returned as a value.

A page runs a batch, and one bad series must not stop the rest. `run_series`
runs a project's own steps in order and says which one failed.
"""

import warnings
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

__all__ = ["SeriesFailure", "SeriesReport", "Stage", "run_series", "scan_name"]

type Stage = Literal["decode", "analyze", "render"]


@dataclass(frozen=True, slots=True)
class SeriesReport:
    """A series that analyzed and rendered.

    `html` is the complete report page. `record` is the project's metric record
    of the analysis, already free of non-finite floats, so it is strict JSON.
    The analysis itself is not kept: the page has no use for it and it is large.
    `warnings` is the text of every warning decoding and analysis raised.
    """

    stem: str
    html: str
    record: dict[str, object]
    warnings: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class SeriesFailure:
    """A series that failed at `stage`, with `reason` (`str(exc)`, or its type name)."""

    stem: str
    stage: Stage
    reason: str
    warnings: tuple[str, ...]


def scan_name(stem: str) -> str:
    """Return the name a page gives a series' scan. It has no path."""
    return f"{stem}.nii.gz"


def run_series[Scan, Analysis](
    stem: str,
    *,
    decode: Callable[[], Scan],
    analyze: Callable[[Scan], Analysis],
    render: Callable[[Analysis], str],
    record: Callable[[Analysis], dict[str, object]],
) -> SeriesReport | SeriesFailure:
    """Run one series' steps in order; a failing step is returned, not raised.

    Only `decode` and `analyze` run under a recording `simplefilter("always")`,
    so every warning about the scan is kept. That filter also revives warnings a
    library silences on purpose, so rendering under it would present, say,
    matplotlib's notices as findings about the scan.
    `warnings.catch_warnings` is process-global, not thread-local.

    An exception from `record` is raised: a record that cannot be built from a
    finished analysis is a bug, not a bad scan.
    """
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            scan = decode()
        except Exception as exc:  # noqa: BLE001 - one series' failure, reported as a value
            return SeriesFailure(stem, "decode", _reason(exc), _messages(caught))
        try:
            analysis = analyze(scan)
        except Exception as exc:  # noqa: BLE001 - one series' failure, reported as a value
            return SeriesFailure(stem, "analyze", _reason(exc), _messages(caught))
    noted = _messages(caught)

    try:
        html = render(analysis)
    except Exception as exc:  # noqa: BLE001 - one series' failure, reported as a value
        return SeriesFailure(stem, "render", _reason(exc), noted)
    return SeriesReport(stem, html, record(analysis), noted)


def _reason(exc: Exception) -> str:
    return str(exc) or type(exc).__name__


def _messages(caught: list[warnings.WarningMessage]) -> tuple[str, ...]:
    """Collect the text of every warning recorded by `catch_warnings`."""
    return tuple(str(w.message) for w in caught)
