"""One root for every error, and the choices an import refuses by name."""

from pathlib import Path

import pytest
from mrqa_scan_kit.convert.session import import_dicom
from mrqa_scan_kit.exceptions import ConversionError, InvalidChoiceError, MrQaError


def test_a_conversion_error_is_a_qa_error_and_a_runtime_error() -> None:
    error = ConversionError("source", "not a directory")
    assert isinstance(error, MrQaError)
    assert isinstance(error, RuntimeError)
    assert error.stage == "source"
    assert error.reason == "not a directory"


@pytest.mark.parametrize("option", [{"names": "QA"}, {"anonymize": "y"}])
def test_an_import_refuses_an_unknown_choice_before_it_starts(
    tmp_path: Path, option: dict[str, str]
) -> None:
    destination = tmp_path / "out"
    with pytest.raises(InvalidChoiceError, match=next(iter(option))):
        import_dicom(tmp_path, destination, **option)  # type: ignore[arg-type]
    assert not destination.exists()
