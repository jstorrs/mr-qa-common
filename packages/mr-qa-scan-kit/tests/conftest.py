"""`fake_dcm2niix` builds the stub converter the import tests drive."""

from collections.abc import Callable
from pathlib import Path

import pytest
from mrqa_scan_kit.testing import fake_dcm2niix_script

FakeDcm2niix = Callable[..., Path]


@pytest.fixture
def fake_dcm2niix(tmp_path: Path) -> FakeDcm2niix:
    """Return a builder of a stub dcm2niix in `tmp_path`; see `fake_dcm2niix_script`."""

    def build(outputs, returncode=0, name="dcm2niix", **kwargs) -> Path:
        return fake_dcm2niix_script(tmp_path, outputs, returncode, name, **kwargs)

    return build
