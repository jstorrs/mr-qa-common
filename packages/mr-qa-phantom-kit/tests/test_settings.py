import math

import pytest
from mrqa_phantom_kit.settings import (
    InvalidSettingError,
    check_range,
    read_json,
    typed_as,
)

DEFAULTS = {"snr": 200.0, "matrix": 256, "coil": "uniform"}


def test_a_range_includes_its_ends_unless_opened() -> None:
    check_range("snr", 5.0, 5.0, 10.0)
    check_range("snr", 10.0, 5.0, 10.0, open_low=True)
    with pytest.raises(InvalidSettingError, match="snr must be above 5 and at most 10"):
        check_range("snr", 5.0, 5.0, 10.0, open_low=True)


@pytest.mark.parametrize("value", [4.9, 10.1, math.nan, math.inf])
def test_a_value_outside_the_range_is_refused(value: float) -> None:
    with pytest.raises(InvalidSettingError, match="snr must be from 5 to 10") as caught:
        check_range("snr", value, 5.0, 10.0)
    assert caught.value.name == "snr"


def test_json_numbers_take_the_type_of_the_default() -> None:
    values = typed_as({"snr": 100, "matrix": 128.0, "coil": "8-channel"}, DEFAULTS)
    assert values == {"snr": 100.0, "matrix": 128, "coil": "8-channel"}
    assert [type(v) for v in values.values()] == [float, int, str]


@pytest.mark.parametrize(
    ("raw", "message"),
    [
        ({"noise": 1}, "names this version knows, got 'noise'"),
        ({"snr": "high"}, "snr must be a number"),
        ({"snr": True}, "snr must be a number"),
        ({"matrix": 1.5}, "matrix must be a whole number"),
        ({"matrix": math.nan}, "matrix must be a whole number"),
        ({"coil": 8}, "coil must be text"),
    ],
)
def test_a_setting_of_the_wrong_kind_is_refused(
    raw: dict[str, object], message: str
) -> None:
    with pytest.raises(InvalidSettingError, match=message):
        typed_as(raw, DEFAULTS)


def test_settings_are_read_from_a_json_object() -> None:
    assert read_json('{"snr": 5}') == {"snr": 5}
    with pytest.raises(InvalidSettingError, match="must be JSON"):
        read_json("{")
    with pytest.raises(InvalidSettingError, match="a JSON object"):
        read_json("[]")
