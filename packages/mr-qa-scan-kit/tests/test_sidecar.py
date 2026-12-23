"""Parsing a BIDS sidecar: text or bytes in, a named refusal for anything else."""

import pytest
from mrqa_scan_kit.exceptions import InvalidScanError
from mrqa_scan_kit.sidecar import parse_sidecar


def test_text_and_bytes_parse_alike() -> None:
    text = '{"EchoTime": 0.03}'
    assert parse_sidecar(text, source="s") == {"EchoTime": 0.03}
    assert parse_sidecar(text.encode(), source="s") == {"EchoTime": 0.03}


@pytest.mark.parametrize(
    ("sidecar", "match"),
    [
        (b"{not json at all", "could not be parsed"),
        (b"[1, 2, 3]", "JSON object"),
        (b'{"FlipAngle": "\xff\xfe"}', "could not be parsed"),  # not UTF-8
    ],
    ids=["malformed", "not-an-object", "not-utf-8"],
)
def test_an_unreadable_sidecar_is_refused_by_name(sidecar: bytes, match: str) -> None:
    with pytest.raises(InvalidScanError, match=match) as info:
        parse_sidecar(sidecar, source="dropped.json")
    assert info.value.field == "BIDS JSON sidecar"
    assert info.value.value == "dropped.json"
