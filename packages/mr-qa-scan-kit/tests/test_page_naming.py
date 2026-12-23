"""`name_outputs`: the names `import_dicom` files dcm2niix's outputs under."""

import json
from pathlib import Path
from typing import Any

import pytest
from mrqa_scan_kit.convert.session import import_dicom
from mrqa_scan_kit.exceptions import NameCollisionError
from mrqa_scan_kit.page.naming import name_outputs
from mrqa_scan_kit.testing import fake_dcm2niix_script

RAW = "dcm2niix_name"
SIDECAR = json.dumps(
    {
        "SeriesNumber": 2,
        "SeriesDescription": "QA_EPI_ISO",
        "AcquisitionDateTime": "2026-09-09T14:30:12.500000",
    }
).encode()


def test_a_sidecar_gives_the_qa_name_to_every_file_of_the_series() -> None:
    files = {f"{RAW}.nii.gz": b"", f"{RAW}.json": SIDECAR, f"{RAW}.bval": b""}

    filed = name_outputs(files)

    qa = "20260909_143012_s002_QA_EPI_ISO"
    assert filed == {
        f"{RAW}.nii.gz": f"{qa}.nii.gz",
        f"{RAW}.json": f"{qa}.json",
        f"{RAW}.bval": f"{qa}.bval",
    }


def test_a_sidecar_with_a_byte_order_mark_gives_the_qa_name() -> None:
    files = {f"{RAW}.nii.gz": b"", f"{RAW}.json": b"\xef\xbb\xbf" + SIDECAR}

    qa = "20260909_143012_s002_QA_EPI_ISO"
    assert name_outputs(files)[f"{RAW}.nii.gz"] == f"{qa}.nii.gz"


def test_a_sidecar_that_does_not_decode_keeps_the_dcm2niix_name() -> None:
    files = {"a.nii.gz": b"", "a.json": b"\xff\xfe{"}

    assert name_outputs(files) == {"a.nii.gz": "a.nii.gz", "a.json": "a.json"}


def test_a_utf8_sidecar_names_an_import_as_the_page_does(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Bytes a cp1252 locale cannot decode, as on Windows.
    sidecar = json.dumps(
        {
            "SeriesNumber": 2,
            "SeriesDescription": "QA_\x81\x90\x9d",
            "AcquisitionDateTime": "2026-09-09T14:30:12.500000",
        },
        ensure_ascii=False,
    ).encode("utf-8")
    real_read_text = Path.read_text

    def locale_read_text(
        self: Path, encoding: str | None = None, *args: Any, **kwargs: Any
    ) -> str:
        return real_read_text(self, encoding or "cp1252", *args, **kwargs)

    # Stands in for the Windows locale default: read_text() with no encoding
    # decodes as cp1252.
    monkeypatch.setattr(Path, "read_text", locale_read_text)
    binary = fake_dcm2niix_script(
        tmp_path, {"2_QA": None}, companions={"2_QA.json": sidecar}
    )

    result = import_dicom(tmp_path, tmp_path / "nifti", binary=binary)

    page = name_outputs({"2_QA.nii.gz": b"", "2_QA.json": sidecar})["2_QA.nii.gz"]
    assert page != "2_QA.nii.gz"
    assert result.series[0].path.name == page


def test_a_series_without_a_sidecar_keeps_the_dcm2niix_name() -> None:
    assert name_outputs({"a.nii.gz": b""}) == {"a.nii.gz": "a.nii.gz"}


def test_a_file_belonging_to_no_nifti_is_left_out() -> None:
    assert name_outputs({"a.nii.gz": b"", "notes.txt": b""}) == {"a.nii.gz": "a.nii.gz"}


def test_a_file_taking_the_name_of_one_left_out_is_refused() -> None:
    qa = name_outputs({"a.nii.gz": b"", "a.json": SIDECAR})["a.json"]
    # A stray file already holds the name the sidecar would be filed under.
    files = {"a.nii.gz": b"", "a.json": SIDECAR, qa: b""}

    with pytest.raises(NameCollisionError) as raised:
        name_outputs(files)

    assert raised.value.collisions == {qa: (qa, "a.json")}
    assert qa in str(raised.value)


def test_a_path_is_refused_as_not_a_bare_filename() -> None:
    with pytest.raises(ValueError, match="bare filenames"):
        name_outputs({"dir/a.nii.gz": b""})


def test_two_filed_inputs_taking_one_name_are_refused() -> None:
    """`a` is filed as `<qa>`, so `a.x.json` becomes `<qa>.x.json`, which series
    `<qa>.x` already holds (it has no sidecar and keeps its own name)."""
    qa = "20260909_143012_s002_QA"
    sidecar = json.dumps(
        {
            "SeriesNumber": 2,
            "SeriesDescription": "QA",
            "AcquisitionDateTime": "2026-09-09T14:30:12.500000",
        }
    ).encode()
    files = {
        "a.nii.gz": b"",
        "a.json": sidecar,
        "a.x.json": b"",
        f"{qa}.x.nii.gz": b"",
        f"{qa}.x.json": b"",
    }

    with pytest.raises(NameCollisionError) as raised:
        name_outputs(files)

    assert raised.value.collisions == {f"{qa}.x.json": ("a.x.json", f"{qa}.x.json")}
