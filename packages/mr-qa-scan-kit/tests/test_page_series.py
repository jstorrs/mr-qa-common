"""`run_series`: a series' report, or the step that failed as a value."""

import warnings
from collections.abc import Callable
from typing import Any

import pytest
from mrqa_scan_kit.page.series import SeriesFailure, SeriesReport, run_series


def _run(**steps: Callable[..., Any]) -> SeriesReport | SeriesFailure:
    """Run a series of steps that succeed, except those given."""
    working: dict[str, Callable[..., Any]] = {
        "decode": lambda: 2,
        "analyze": lambda scan: scan * 3,
        "render": lambda analysis: f"<p>{analysis}</p>",
        "record": lambda analysis: {"value": analysis},
    }
    return run_series("a", **(working | steps))


def _fail(message: str = "") -> Callable[..., Any]:
    def step(*args: object) -> None:
        warnings.warn("on the way", stacklevel=2)
        raise ValueError(message)

    return step


def test_each_step_takes_the_last_ones_result() -> None:
    assert _run() == SeriesReport("a", "<p>6</p>", {"value": 6}, ())


@pytest.mark.parametrize("stage", ["decode", "analyze"])
def test_a_failing_step_is_named_with_its_reason_and_warnings(stage: str) -> None:
    result = _run(**{stage: _fail("bad scan")})
    assert result == SeriesFailure("a", stage, "bad scan", ("on the way",))  # type: ignore[arg-type]


def test_a_failure_with_an_empty_message_names_its_type() -> None:
    result = _run(decode=_fail())
    assert isinstance(result, SeriesFailure)
    assert result.reason == "ValueError"


def test_rendering_keeps_the_scans_warnings_and_adds_none_of_its_own() -> None:
    def analyze(scan: int) -> int:
        warnings.warn("about the scan", stacklevel=2)
        return scan

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        result = _run(analyze=analyze, render=_fail("no figure"))
    assert result == SeriesFailure("a", "render", "no figure", ("about the scan",))


def test_a_record_that_cannot_be_built_is_raised() -> None:
    with pytest.raises(ValueError, match="bug"), warnings.catch_warnings():
        warnings.simplefilter("ignore")
        _run(record=_fail("bug"))


def test_the_callers_warning_filters_are_restored() -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        _run()
        assert warnings.filters[0][0] == "error"
