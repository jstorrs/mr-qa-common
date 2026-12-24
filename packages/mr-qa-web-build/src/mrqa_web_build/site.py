"""Assemble a project's GitHub Pages site from its built parts.

The site's root is a directory the project already has: its built documentation,
or a page it keeps by hand. The browser pages go beside it under `app/`, where
their footers say the latest version is. `app/index.html` names the build, and
offers to open or save each page as `web/build.json` describes it.
"""

import html
import re
import shutil
from pathlib import Path

from .project import Page, Project

__all__ = ["app_index", "assemble", "build_info"]

APP = "app"

# The footer line the build writes (web-kit's build/build-info.mjs).
_BUILD_INFO = re.compile(
    r'<p id="build-info" data-version="([^"]*)" data-commit="([^"]*)">'
)


def build_info(page: str) -> tuple[str, str]:
    """Return a page's (version, commit) from its footer.

    Raises ValueError when the page has no footer line, which means the web
    build did not write it.
    """
    match = _BUILD_INFO.search(page)
    if match is None:
        raise ValueError(
            'the page has no <p id="build-info">; build it with `make web`'
        )
    return html.unescape(match[1]), html.unescape(match[2])


def _section(page: Page, size: int) -> str:
    href = html.escape(page.output)
    return f"""<h2>{html.escape(page.title)}</h2>
<p>{html.escape(page.summary)} One HTML file of {size / 1_000_000:.0f} MB.</p>
<ul>
<li><a href="{href}">Open it here</a></li>
<li><a href="{href}" download="{href}">Save it</a>
  to run from your own disk, with no network</li>
</ul>
"""


def app_index(
    project: Project, version: str, commit: str, sizes: dict[str, int]
) -> str:
    """Return the landing page of `app/`; `sizes` are the pages' bytes by file name."""
    name = html.escape(project.name)
    build = html.escape(version + (f", built from {commit[:7]}" if commit else ""))
    label = html.escape(project.site_label[:1].upper() + project.site_label[1:])
    sections = "".join(_section(page, sizes[page.output]) for page in project.pages)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>{name} in the browser</title>
<style>
body {{
  font: 16px/1.5 system-ui, sans-serif;
  max-width: 40rem; margin: 2rem auto; padding: 0 16px;
}}
</style>
</head>
<body>
<h1>{name} in the browser</h1>
<p>{name} {build}. Each tool runs in your browser, offline, and sends nothing
anywhere.</p>
{sections}<h2>More</h2>
<ul>
<li><a href="../">{label}</a></li>
<li><a href="{html.escape(project.repository)}">Source code on GitHub</a></li>
</ul>
</body>
</html>
"""


def assemble(project: Project, root: Path, out: Path) -> None:
    """Write the site to `out`: a copy of `root`, and `web/dist`'s pages in `app/`.

    Exits with a message, writing nothing, when `out` exists, `root` is not a
    built site, a page is missing or has no footer line, or the pages come from
    different builds.
    """
    if out.exists():
        raise SystemExit(f"{out}: already exists")
    if not (root / "index.html").is_file():
        raise SystemExit(f"{root}: no index.html, which the site's root needs")
    if (root / APP).exists():
        raise SystemExit(f"{root}: already has {APP}/, where the pages go")
    built: dict[str, bytes] = {}
    builds: set[tuple[str, str]] = set()
    for page in project.pages:
        path = project.web / "dist" / page.output
        if not path.is_file():
            raise SystemExit(f"{path} is missing; build it with `make web`")
        built[page.output] = path.read_bytes()
        try:
            builds.add(build_info(built[page.output].decode()))
        except ValueError as problem:
            raise SystemExit(f"{path}: {problem}") from None
    if len(builds) != 1:
        raise SystemExit(
            f"{', '.join(built)} have different build-info; build them together "
            "with `make web`"
        )
    ((version, commit),) = builds
    sizes = {name: len(data) for name, data in built.items()}
    shutil.copytree(root, out)
    (out / APP).mkdir()
    for name, data in built.items():
        (out / APP / name).write_bytes(data)
    (out / APP / "index.html").write_text(
        app_index(project, version, commit, sizes), encoding="utf-8"
    )
