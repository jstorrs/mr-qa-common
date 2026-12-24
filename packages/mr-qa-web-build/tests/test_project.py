"""`web/build.json`: what it may leave out, and how it is refused."""

from pathlib import Path
from typing import Any

import pytest
from mrqa_web_build.project import parse_project, read_project


def _page(name: str, **fields: Any) -> dict[str, Any]:
    return {
        "name": name,
        "output": f"{name}.html",
        "title": name,
        "summary": "Does a thing.",
        "roots": ["numpy"],
        "locked": ["nibabel"],
        "workspace": ["x-core"],
        **fields,
    }


def _config(*pages: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": "x",
        "repository": "https://example.com/x",
        "siteLabel": "documentation",
        "excluded": ["Setup_Tools"],
        "pages": list(pages),
    }


def test_what_two_pages_share_is_listed_once_in_order() -> None:
    config = _config(
        _page("qa", workspace=["x-core", "x-web"]),
        _page("phantom", locked=["pydicom", "nibabel"], workspace=["x-phantom"]),
    )
    project = parse_project(config, Path("/p"))
    assert project.workspace == ("x-core", "x-web", "x-phantom")
    assert project.locked == ("nibabel", "pydicom")
    assert project.excluded == {"setup-tools"}
    assert project.vendor == Path("/p/web/vendor")


@pytest.mark.parametrize(
    ("config", "problem"),
    [
        (_config(), "no pages"),
        (_config(_page("qa"), _page("qa")), "share a name"),
        ({"name": "x", "excluded": []}, "no 'pages'"),
        (_config({"name": "qa"}), "no 'output'"),
    ],
)
def test_a_wrong_file_is_refused_by_name(config: dict[str, Any], problem: str) -> None:
    with pytest.raises(ValueError, match=rf"web/build.json: .*{problem}"):
        parse_project(config, Path())


def test_outside_a_project_the_missing_file_is_named(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match=r"build\.json is missing"):
        read_project(tmp_path)
