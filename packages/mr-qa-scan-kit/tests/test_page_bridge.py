"""The worker's helpers: buffers in, strict JSON out."""

import json

import pytest
from mrqa_scan_kit.documents import document_text, strict_json
from mrqa_scan_kit.page.bridge import (
    copy_bytes,
    names_json,
    series_json,
)
from mrqa_scan_kit.page.series import SeriesFailure, SeriesReport
from mrqa_scan_kit.versions import installed_version


def test_a_memoryview_is_copied_as_pyodide_hands_it_over() -> None:
    assert copy_bytes(memoryview(b"ab")) == b"ab"


def test_a_value_that_is_not_a_buffer_is_a_type_error_not_zero_bytes() -> None:
    with pytest.raises(TypeError, match="got int"):
        copy_bytes(5)  # type: ignore[arg-type]
    with pytest.raises(TypeError, match="got str"):
        names_json({"a.nii.gz": "text"})  # type: ignore[dict-item]


@pytest.mark.parametrize("value", [float("nan"), float("inf")])
def test_a_non_finite_float_is_refused_not_written(value: float) -> None:
    with pytest.raises(ValueError, match="Out of range float"):
        strict_json({"x": value})
    with pytest.raises(ValueError, match="Out of range float"):
        document_text({"x": value})


def test_a_report_carries_its_document_as_file_text() -> None:
    report = SeriesReport("a", "<p>", {"tr": 2.0}, ("careful",))

    parsed = json.loads(series_json(report, lambda r: {"scans": [r.record]}))

    assert parsed == {
        "kind": "report",
        "stem": "a",
        "html": "<p>",
        "record": {"tr": 2.0},
        "warnings": ["careful"],
        "record_document_json": (
            '{\n  "scans": [\n    {\n      "tr": 2.0\n    }\n  ]\n}\n'
        ),
    }


def test_a_failure_carries_no_document() -> None:
    failure = SeriesFailure("a", "decode", "junk", ())

    parsed = json.loads(series_json(failure, lambda r: r.record))

    assert parsed == {
        "kind": "failure",
        "stem": "a",
        "stage": "decode",
        "reason": "junk",
        "warnings": [],
    }


def test_names_come_back_as_an_object() -> None:
    assert json.loads(names_json({"a.nii.gz": memoryview(b"")})) == {
        "a.nii.gz": "a.nii.gz"
    }


def test_a_version_is_unknown_when_nothing_is_installed() -> None:
    assert installed_version("mr-qa-scan-kit") != "unknown"
    assert installed_version("no-such-distribution") == "unknown"
