"""What a project's browser pages are and carry, from its `web/build.json`.

The Vite build (`@mr-qa/web-kit/build`) reads the same file, so the Python half
and the JavaScript half of a build cannot disagree about a page.

```json
{
  "name": "fmri-qa",
  "repository": "https://github.com/jstorrs/fmri-qa",
  "site": "https://jstorrs.github.io/fmri-qa/",
  "siteLabel": "documentation",
  "versionFrom": "packages/fmri-qa-web/pyproject.toml",
  "excluded": ["setuptools"],
  "pages": [
    {
      "name": "qa",
      "input": "index.html",
      "output": "fmri-qa.html",
      "title": "fMRI stability QA",
      "summary": "Analyzes phantom scans and writes a report.",
      "budgetMB": 72,
      "roots": ["numpy", "scipy"],
      "locked": ["nibabel"],
      "workspace": ["fmri-qa-core", "fmri-qa-web"]
    }
  ]
}
```

`roots` are the Pyodide packages the page's wheels require directly, `locked`
the wheels taken from the url and hash in `uv.lock`, and `workspace` the
project's own distributions in the order they are unpacked. The first page is
the main one: it alone carries dcm2niix, and its Pyodide packages must include
every other page's. `title` and `summary` describe a page on the site's landing
page. `excluded` packages are left out of Pyodide's lock.
"""

import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import cast

from packaging.utils import canonicalize_name

__all__ = ["Page", "Project", "parse_project", "read_project"]


@dataclass(frozen=True, slots=True)
class Page:
    """One single-file page and the Python it carries."""

    name: str
    output: str  # its file name in web/dist
    title: str
    summary: str  # a sentence or two
    roots: tuple[str, ...]
    locked: tuple[str, ...]
    workspace: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class Project:
    """A project's pages, and where its files are."""

    name: str
    root: Path
    repository: str  # its URL
    site_label: str  # what the site's root is, as a link says it
    pages: tuple[Page, ...]
    excluded: frozenset[str]  # normalized names

    @property
    def web(self) -> Path:
        """The page's source directory."""
        return self.root / "web"

    @property
    def vendor(self) -> Path:
        """Where `vendor` puts what the pages embed."""
        return self.web / "vendor"

    @property
    def notices(self) -> Path:
        """The hand-kept licence texts."""
        return self.web / "notices"

    @property
    def node_modules(self) -> Path:
        """The page's npm install."""
        return self.web / "node_modules"

    @property
    def workspace(self) -> tuple[str, ...]:
        """Every distribution of the project that a page carries, once."""
        return tuple(dict.fromkeys(n for p in self.pages for n in p.workspace))

    @property
    def locked(self) -> tuple[str, ...]:
        """Every wheel from `uv.lock` that a page carries, once."""
        return tuple(dict.fromkeys(n for p in self.pages for n in p.locked))


def parse_project(config: Mapping[str, object], root: Path) -> Project:
    """Return the project `web/build.json` describes; `ValueError` when it is wrong."""

    def page(entry: Mapping[str, object]) -> Page:
        def names(key: str) -> tuple[str, ...]:
            return tuple(cast("list[str]", entry[key]))

        return Page(
            name=str(entry["name"]),
            output=str(entry["output"]),
            title=str(entry["title"]),
            summary=str(entry["summary"]),
            roots=names("roots"),
            locked=names("locked"),
            workspace=names("workspace"),
        )

    try:
        pages = tuple(
            page(p) for p in cast("list[Mapping[str, object]]", config["pages"])
        )
        excluded = frozenset(
            canonicalize_name(n) for n in cast("list[str]", config["excluded"])
        )
        name, repository, site_label = (
            str(config[key]) for key in ("name", "repository", "siteLabel")
        )
    except KeyError as missing:
        raise ValueError(f"web/build.json: no {missing.args[0]!r}") from None
    if not pages:
        raise ValueError("web/build.json: no pages")
    if len({p.name for p in pages}) != len(pages):
        raise ValueError("web/build.json: two pages share a name")
    return Project(
        name=name,
        root=root,
        repository=repository,
        site_label=site_label,
        pages=pages,
        excluded=excluded,
    )


def read_project(root: Path) -> Project:
    """Read `web/build.json` under `root`; exit naming it when it is missing."""
    path = root / "web" / "build.json"
    if not path.is_file():
        raise SystemExit(f"{path} is missing; run this from the project's root")
    return parse_project(json.loads(path.read_text(encoding="utf-8")), root)
