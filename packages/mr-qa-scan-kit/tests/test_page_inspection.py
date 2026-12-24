"""The analyses kept for looking at, and the pixels sent to the page."""

import base64

import numpy as np
import pytest
from mrqa_scan_kit.page.inspection import RecentAnalyses, digest, encode_images
from mrqa_scan_kit.page.series import SeriesFailure


def test_digest_tells_an_absent_sidecar_from_an_empty_one() -> None:
    keys = {
        digest(b"a", None),
        digest(b"a", b""),
        digest(b"a", b"b"),
        digest(b"b", None),
    }
    assert len(keys) == 4


def test_the_analysis_used_longest_ago_is_dropped() -> None:
    recent = RecentAnalyses[str](limit=2)
    recent.put(b"1", "one")
    recent.put(b"2", "two")
    assert recent.get(b"1") == "one"
    recent.put(b"3", "three")
    assert recent.get(b"2") is None
    assert recent.get(b"1") == "one"


def test_get_or_make_makes_only_what_is_not_kept() -> None:
    recent = RecentAnalyses[str](limit=2)
    made = []

    def make() -> None:
        made.append(1)
        recent.put(b"1", "one")

    assert recent.get_or_make(b"1", make) == "one"
    assert recent.get_or_make(b"1", make) == "one"
    assert len(made) == 1


def test_get_or_make_passes_a_failure_on() -> None:
    recent = RecentAnalyses[str](limit=1)
    failure = SeriesFailure("a", "decode", "no", ())
    assert recent.get_or_make(b"1", lambda: failure) is failure
    with pytest.raises(RuntimeError, match="not kept"):
        recent.get_or_make(b"1", lambda: None)


def test_encoded_images_use_the_whole_range() -> None:
    images = np.array([[[0.0, -1.0], [2.0, 4.0]]])
    encoded = encode_images(images)
    pixels = np.frombuffer(base64.b64decode(str(encoded["pixels"])), "<u2")
    assert (encoded["count"], encoded["rows"], encoded["columns"]) == (1, 2, 2)
    assert pixels.tolist() == [0, 0, 32768, 65535]
    assert encoded["scale"] == 65535 / 4


def test_dark_images_stay_dark() -> None:
    assert encode_images(np.zeros((1, 2, 2)))["scale"] == 1.0
