import sys
import warnings

import pytest
from mrqa_scan_kit.diagnostics import attributed_warnings


def test_warnings_name_the_scan_and_follow_the_blocks_own_error(capsys) -> None:
    with attributed_warnings("bad.nii.gz"):
        warnings.warn("TR missing", UserWarning, stacklevel=2)
        sys.stderr.write("ERROR: unreadable\n")
    assert capsys.readouterr().err.splitlines() == [
        "ERROR: unreadable",
        "bad.nii.gz: warning: TR missing",
    ]


def _warn_then_fail() -> None:
    warnings.warn("TR missing", UserWarning, stacklevel=2)
    raise ValueError("unreadable")


def test_warnings_are_printed_when_the_block_raises(capsys) -> None:
    with pytest.raises(ValueError, match="unreadable"), attributed_warnings("bad"):
        _warn_then_fail()
    assert "bad: warning: TR missing" in capsys.readouterr().err
