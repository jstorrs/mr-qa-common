"""A warning names the caller's line, through this package and the projects' own."""

import sys
import types
import warnings
from pathlib import Path

import pytest
from mrqa_scan_kit.convert.flags import build_args


def _load(directory: Path, name: str) -> types.ModuleType:
    """Load a package `name` whose `call` runs the callable it is given."""
    package = directory / name
    package.mkdir()
    source = package / "__init__.py"
    source.write_text("def call(f):\n    return f()\n")
    module = types.ModuleType(name)
    module.__file__ = str(source)
    exec(compile(source.read_text(), str(source), "exec"), module.__dict__)  # noqa: S102
    return module


def _warned_at(f) -> str:
    with warnings.catch_warnings(record=True) as record:
        warnings.simplefilter("always")
        f()
    (warning,) = record
    return warning.filename


def test_a_warning_skips_this_packages_frames() -> None:
    assert _warned_at(lambda: build_args("in", "out", extra=["-l", "y"])) == __file__


@pytest.mark.parametrize(
    ("name", "skipped"), [("acrqa_io", True), ("fmriqa", True), ("fmriqa_cli", False)]
)
def test_a_warning_skips_the_projects_core_and_io_but_not_their_commands(
    tmp_path, monkeypatch, name, skipped
) -> None:
    module = _load(tmp_path, name)
    monkeypatch.setitem(sys.modules, name, module)
    # The callable itself lives in the package, so the next frame out decides.
    exec(  # noqa: S102
        compile(
            "from mrqa_scan_kit.warn import warn\ndef go():\n    warn('x')\n",
            str(module.__file__),
            "exec",
        ),
        module.__dict__,
    )

    assert _warned_at(module.go) == (__file__ if skipped else module.__file__)
