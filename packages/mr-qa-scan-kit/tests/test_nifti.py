"""Decoding NIfTI bytes: both formats and byte orders in, damaged bytes refused."""

import gzip

import nibabel as nib
import numpy as np
import pytest
from mrqa_scan_kit.exceptions import InvalidScanError
from mrqa_scan_kit.nifti import image_data, image_from_bytes

_DATA = np.arange(8 * 8 * 2, dtype=np.uint16).reshape(8, 8, 2)


def _image(image_type: type[nib.Nifti1Image] = nib.Nifti1Image) -> nib.Nifti1Image:
    return image_type(_DATA, affine=np.diag([3.0, 3.0, 3.0, 1.0]))


@pytest.mark.parametrize("image_type", [nib.Nifti1Image, nib.Nifti2Image])
@pytest.mark.parametrize("pack", [bytes, gzip.compress], ids=["nii", "nii.gz"])
def test_both_formats_decode_gzipped_or_not(image_type, pack) -> None:
    img = image_from_bytes(pack(_image(image_type).to_bytes()), name="scan")
    data = image_data(img, name="scan")
    assert data.dtype == np.float64
    assert np.array_equal(data, _DATA)


def test_a_big_endian_header_is_accepted() -> None:
    img = _image()
    swapped = nib.Nifti1Image(
        _DATA.astype(">u2"), img.affine, img.header.as_byteswapped(">")
    )
    assert swapped.to_bytes()[:4] == (348).to_bytes(4, "big")
    decoded = image_from_bytes(swapped.to_bytes(), name="scan")
    assert np.array_equal(image_data(decoded, name="scan"), _DATA)


def test_header_scaling_is_applied() -> None:
    img = _image()
    img.header.set_slope_inter(2.0, 10.0)
    decoded = image_from_bytes(img.to_bytes(), name="scan")
    stored = np.asarray(img.dataobj)
    assert np.array_equal(image_data(decoded, name="scan"), stored * 2 + 10)


@pytest.mark.parametrize(
    "data", [b"", b"not a nifti", gzip.compress(b"not a nifti either")]
)
def test_bytes_that_are_not_a_nifti_are_refused_by_name(data: bytes) -> None:
    with pytest.raises(InvalidScanError, match="NIfTI") as info:
        image_from_bytes(data, name="dropped.nii.gz")
    assert info.value.value == "dropped.nii.gz"


def _corrupt_crc(compressed: bytes) -> bytes:
    """Flip a bit of the gzip trailer's CRC-32, leaving the deflate data whole."""
    crc = len(compressed) - 8
    return compressed[:crc] + bytes([compressed[crc] ^ 1]) + compressed[crc + 1 :]


@pytest.mark.parametrize(
    "damage",
    [
        lambda nii: nii[: len(nii) // 2],  # samples cut short
        lambda nii: nii[:200],  # header cut short
        lambda nii: gzip.compress(nii)[:100],  # gzip stream cut short
        lambda nii: _corrupt_crc(gzip.compress(nii)),
        lambda nii: gzip.compress(nii) + b"junk",
    ],
    ids=["truncated-nii", "truncated-header", "truncated-gz", "bad-crc", "trailing"],
)
def test_damaged_bytes_are_refused_by_name(damage) -> None:
    nifti = damage(_image().to_bytes())
    with pytest.raises(InvalidScanError, match="could not be decoded") as info:
        image_data(image_from_bytes(nifti, name="dropped.nii"), name="dropped.nii")
    assert info.value.value == "dropped.nii"


@pytest.mark.parametrize("pair_type", [nib.Nifti1Pair, nib.Nifti2Pair])
def test_the_header_of_a_nifti_pair_is_refused_by_name(pair_type) -> None:
    pair = pair_type(_DATA, np.eye(4))
    with pytest.raises(InvalidScanError, match=r"NIfTI pair \(\.hdr/\.img\)") as info:
        image_from_bytes(pair.header.binaryblock, name="scan.hdr")
    assert info.value.value == "scan.hdr"
