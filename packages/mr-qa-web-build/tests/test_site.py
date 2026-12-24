"""The assembled site: a root the project has, and the browser pages under app/."""

import re
from pathlib import Path

import pytest
from mrqa_web_build.links import broken_links
from mrqa_web_build.project import Page, Project
from mrqa_web_build.site import assemble, build_info

PAGE = (
    '<html><body><p id="build-info" data-version="0.1.0" '
    'data-commit="8ec80a3929eecf33">x 0.1.0</p></body></html>'
)


def _page(name: str, title: str) -> Page:
    return Page(name, f"{name}.html", title, "Does <a thing>.", (), (), ())


@pytest.fixture
def project(tmp_path: Path) -> Project:
    """Return a project whose web/dist holds two pages of one build."""
    pages = (_page("qa", "Analysis"), _page("phantom", "Simulator"))
    dist = tmp_path / "web" / "dist"
    dist.mkdir(parents=True)
    for page in pages:
        (dist / page.output).write_text(PAGE, encoding="utf-8")
    return Project(
        "x", tmp_path, "https://example.com/x", "what x is", pages, frozenset()
    )


@pytest.fixture
def root(tmp_path: Path) -> Path:
    """Return a site's root of one page."""
    root = tmp_path / "root"
    root.mkdir()
    (root / "index.html").write_text('<a href="app/">the app</a>', encoding="utf-8")
    return root


def test_the_pages_go_under_app_with_a_landing_page(
    project: Project, root: Path, tmp_path: Path
) -> None:
    out = tmp_path / "build" / "out"
    assemble(project, root, out)
    landing = (out / "app" / "index.html").read_text(encoding="utf-8")
    assert "x 0.1.0, built from 8ec80a3." in landing
    assert '<a href="phantom.html" download="phantom.html">' in landing
    assert "Does &lt;a thing&gt;." in landing
    assert '<a href="../">What x is</a>' in landing
    assert (out / "app" / "qa.html").read_text(encoding="utf-8") == PAGE
    assert broken_links(out) == []


def _other_build(project: Project, root: Path, out: Path) -> None:
    page = project.web / "dist" / "phantom.html"
    page.write_text(PAGE.replace("8ec80a39", "00000000"), encoding="utf-8")


def _no_footer(project: Project, root: Path, out: Path) -> None:
    (project.web / "dist" / "qa.html").write_text("<html></html>", encoding="utf-8")


def _no_page(project: Project, root: Path, out: Path) -> None:
    (project.web / "dist" / "qa.html").unlink()


def _no_root(project: Project, root: Path, out: Path) -> None:
    (root / "index.html").unlink()


def _app_in_root(project: Project, root: Path, out: Path) -> None:
    (root / "app").mkdir()


@pytest.mark.parametrize(
    ("spoil", "problem"),
    [
        (_other_build, "different build-info"),
        (_no_footer, "qa.html: the page has no"),
        (_no_page, "qa.html is missing"),
        (_no_root, "no index.html"),
        (_app_in_root, "already has app/"),
    ],
)
def test_a_site_that_cannot_be_right_is_not_written(
    project: Project, root: Path, tmp_path: Path, spoil, problem: str
) -> None:
    out = tmp_path / "out"
    spoil(project, root, out)
    with pytest.raises(SystemExit, match=re.escape(problem)):
        assemble(project, root, out)
    assert not out.exists()


def test_an_existing_output_is_kept(project: Project, root: Path) -> None:
    with pytest.raises(SystemExit, match="already exists"):
        assemble(project, root, root)


def test_build_info_unescapes_and_allows_no_commit() -> None:
    footer = '<p id="build-info" data-version="1&amp;2" data-commit="">'
    assert build_info(footer) == ("1&2", "")
