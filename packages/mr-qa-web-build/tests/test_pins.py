"""The shared package pins that `uv lock` and `npm ci` do not compare."""

import json
from pathlib import Path

import pytest
from mrqa_web_build.pins import check_shared_pins, npm_problems, python_problems

BASE = "https://example.org/releases"


def _wheel(version: str) -> str:
    return f"{BASE}/kit-{version}/mr_qa_kit-{version}-py3-none-any.whl"


def _pyproject(pin: str, url_version: str) -> dict[str, object]:
    return {
        "project": {"dependencies": ["numpy>=2", f"mr-qa-kit[nifti]{pin}"]},
        "tool": {
            "uv": {
                "sources": {
                    "mr-qa-kit": {"url": _wheel(url_version)},
                    "sibling": {"workspace": True},
                }
            }
        },
    }


def _lock(version: str) -> dict[str, object]:
    return {
        "package": [
            {
                "name": "mr-qa-kit",
                "version": version,
                "source": {"url": _wheel(version)},
            }
        ]
    }


def test_agreeing_pins_pass() -> None:
    assert python_problems({"a": _pyproject("==0.2.0", "0.2.0")}, _lock("0.2.0")) == []


def test_a_stale_requirement_is_named_with_its_file() -> None:
    files = {
        "a": _pyproject("==0.2.0", "0.2.0"),
        "b": _pyproject("==0.1.0", "0.2.0"),
    }
    assert python_problems(files, _lock("0.2.0")) == [
        "b: mr-qa-kit[nifti]==0.1.0 should be ==0.2.0, as in uv.lock"
    ]


def test_a_floor_is_not_a_pin() -> None:
    files = {"a": _pyproject(">=0.1.0", "0.2.0")}
    assert len(python_problems(files, _lock("0.2.0"))) == 1


def test_a_stale_url_is_reported() -> None:
    files = {"a": _pyproject("==0.2.0", "0.1.0")}
    assert python_problems(files, _lock("0.2.0")) == [
        "a: mr-qa-kit's url is not the one in uv.lock"
    ]


def test_groups_and_extras_are_checked_against_another_files_source() -> None:
    files = {
        "source": _pyproject("==0.2.0", "0.2.0"),
        "group": {
            "dependency-groups": {"dev": [{"include-group": "x"}, "mr-qa-kit==0.1.0"]}
        },
        "extra": {"project": {"optional-dependencies": {"x": ["mr-qa-kit==0.1.0"]}}},
    }
    assert [p.split(":")[0] for p in python_problems(files, _lock("0.2.0"))] == [
        "group",
        "extra",
    ]


def _npm_lock(stated: str, resolved: str) -> dict[str, object]:
    return {
        "packages": {
            "": {"dependencies": {"kit": stated}},
            "node_modules/kit": {"resolved": resolved},
        }
    }


def test_npm_urls_must_match_the_lock() -> None:
    package = {"dependencies": {"kit": f"{BASE}/2.tgz", "vite": "8.3.8"}}
    new, old = f"{BASE}/2.tgz", f"{BASE}/1.tgz"
    assert npm_problems(package, _npm_lock(new, new)) == []
    assert len(npm_problems(package, _npm_lock(old, old))) == 1
    assert len(npm_problems(package, _npm_lock(new, old))) == 1


def test_the_command_exits_naming_the_file(tmp_path: Path) -> None:
    package = tmp_path / "packages" / "one"
    package.mkdir(parents=True)
    (tmp_path / "web").mkdir()
    (tmp_path / "pyproject.toml").write_text("")
    (package / "pyproject.toml").write_text(
        '[project]\ndependencies = ["mr-qa-kit==0.1.0"]\n'
        f'[tool.uv.sources]\nmr-qa-kit = {{ url = "{_wheel("0.2.0")}" }}\n'
    )
    (tmp_path / "uv.lock").write_text(
        '[[package]]\nname = "mr-qa-kit"\nversion = "0.2.0"\n'
        f'source = {{ url = "{_wheel("0.2.0")}" }}\n'
    )
    for name in ("package.json", "package-lock.json"):
        (tmp_path / "web" / name).write_text(json.dumps({}))
    with pytest.raises(SystemExit, match=r"packages/one/pyproject\.toml: mr-qa-kit"):
        check_shared_pins(tmp_path)
