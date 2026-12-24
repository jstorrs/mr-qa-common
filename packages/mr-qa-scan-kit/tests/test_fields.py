import math
import warnings
from collections.abc import Callable

import pytest
from mrqa_scan_kit import fields

type Reader = Callable[[dict[str, object], str], object]


@pytest.mark.parametrize(
    ("read", "value", "expected"),
    [
        (fields.number, 0, 0.0),
        (fields.positive_number, 1.5, 1.5),
        (fields.integer, -3, -3),
        (fields.positive_integer, 3, 3),
        (fields.whole_number, 256.0, 256),
        (fields.text, "Prisma", "Prisma"),
        (fields.text, 12345, "12345"),
        (fields.text, ["ORIGINAL", "PRIMARY"], "ORIGINAL\\PRIMARY"),
    ],
)
def test_a_field_is_read_without_a_warning(
    read: Reader, value: object, expected: object
) -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        assert read({"Key": value}, "Key") == expected
        assert read({}, "Key") is None
        assert read({"Key": None}, "Key") is None


@pytest.mark.parametrize(
    ("read", "value", "expected"),
    [
        (fields.number, "3", "a number"),
        (fields.number, True, "a number"),
        (fields.number, math.inf, "a finite number"),
        (fields.number, 10**400, "a finite number"),
        (fields.positive_number, 0, "a positive number"),
        (fields.integer, 3.0, "an integer"),
        (fields.integer, True, "an integer"),
        (fields.positive_integer, 0, "a positive integer"),
        (fields.whole_number, 256.5, "an integer"),
        (fields.whole_number, -256.0, "an integer"),
        (fields.text, True, "text"),
        (fields.text, ["a", 1], "text"),
        (fields.text, {}, "text"),
    ],
)
def test_a_malformed_field_is_unknown_and_named(
    read: Reader, value: object, expected: str
) -> None:
    with pytest.warns(UserWarning, match=rf"sidecar Key .* is not {expected}"):
        assert read({"Key": value}, "Key") is None


@pytest.mark.parametrize(
    ("sidecar", "expected"),
    [
        ({"AcquisitionDateTime": "2026-09-09T14:30:12.5"}, "2026-09-09 14:30:12"),
        (
            {"AcquisitionDate": "2026-09-09", "AcquisitionTime": "14:30:12.5"},
            "2026-09-09 14:30:12",
        ),
        ({"AcquisitionTime": "14:30:12.5"}, "14:30:12"),
        ({}, None),
    ],
)
def test_the_acquisition_time_is_read_from_what_there_is(
    sidecar: dict[str, object], expected: str | None
) -> None:
    assert fields.acquisition_time(sidecar) == expected
