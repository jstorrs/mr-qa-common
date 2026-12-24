"""The pure modules stay importable in a browser: no files, processes or wheels.

A page running dcm2niix as WASM has a list of filenames and sidecar bytes, and
needs the names `import_dicom` would file them under. Pyodide has no native
dcm2niix and no subprocess. Each module is imported in a fresh interpreter,
since this process has the rest loaded by other tests.
"""

import subprocess
import sys

import pytest

_FORBIDDEN = (
    "dcm2niix",
    "nibabel",
    "numpy",
    "shutil",
    "subprocess",
    "tempfile",
    "mrqa_scan_kit.convert.runner",
    "mrqa_scan_kit.convert.session",
    "mrqa_scan_kit.nifti",
    "mrqa_scan_kit.rename",
)


def _loaded(module: str) -> list[str]:
    """Return the forbidden modules that importing `module` alone loads."""
    script = (
        f"import sys, {module}\n"
        f"print(*(m for m in {_FORBIDDEN!r} if m in sys.modules), sep='\\n')"
    )
    result = subprocess.run(  # noqa: S603 - fixed script, not untrusted input
        [sys.executable, "-c", script], capture_output=True, text=True, check=True
    )
    return result.stdout.split()


@pytest.mark.parametrize(
    "module",
    [
        "convert.filing",
        "convert.flags",
        "convert.naming",
        "documents",
        "exceptions",
        "fields",
        "page.bridge",
        "page.naming",
        "page.series",
        "paths",
        "sidecar",
        "types",
        "warn",
    ],
)
def test_a_pure_module_loads_nothing_a_browser_lacks(module: str) -> None:
    assert _loaded(f"mrqa_scan_kit.{module}") == []


def test_the_probe_would_see_a_forbidden_module() -> None:
    """Negative control, so the probe cannot pass by failing to see anything."""
    loaded = _loaded("mrqa_scan_kit.convert.session")
    assert {"subprocess", "mrqa_scan_kit.convert.runner"} <= set(loaded)
