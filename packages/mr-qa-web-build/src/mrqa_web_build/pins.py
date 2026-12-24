"""Check that every pin of a shared package names the same release.

mr-qa-common's packages are GitHub release files, so a project names one in up
to four places: an `==` requirement, the wheel's url in `[tool.uv.sources]`,
`uv.lock`, and for the npm packages `web/package.json` and its lock. `uv lock`
takes the wheel from the url and never compares it with the requirement, so a
stale `==` passes it and fails only where the built wheels are installed.

It reads files alone: no network, no environment and no npm install.
"""

import json
import tomllib
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import cast

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name, parse_wheel_filename

__all__ = ["check_shared_pins", "npm_problems", "python_problems"]

type Table = Mapping[str, object]


def _table(parent: Table, *keys: str) -> Table:
    """Return the table at `keys`, empty where any of them is missing."""
    for key in keys:
        parent = cast("Table", parent.get(key, {}))
    return parent


def _requirements(pyproject: Table) -> Iterator[Requirement]:
    """Yield every requirement a pyproject states, its extras and groups included."""
    project = _table(pyproject, "project")
    lists = [
        project.get("dependencies", []),
        *_table(project, "optional-dependencies").values(),
        *_table(pyproject, "dependency-groups").values(),
    ]
    for entries in lists:
        for entry in cast("list[object]", entries):
            if isinstance(entry, str):  # the rest are `include-group` tables
                yield Requirement(entry)


def _url_sources(pyproject: Table) -> dict[str, str]:
    """Map each distribution a pyproject takes from a url to that url."""
    sources = _table(pyproject, "tool", "uv", "sources")
    return {
        canonicalize_name(name): str(source["url"])
        for name, source in sources.items()
        if isinstance(source, dict) and "url" in source
    }


def python_problems(pyprojects: Mapping[str, Table], uv_lock: Table) -> list[str]:
    """Return each way the pins of the url-sourced distributions disagree.

    `pyprojects` maps the name to report a file by to its contents. A
    distribution counts when any of them takes it from a url.
    """
    packages = cast("list[dict[str, object]]", uv_lock.get("package", []))
    locked = {str(p["name"]): p for p in packages}
    sources = {file: _url_sources(p) for file, p in pyprojects.items()}
    shared = {name for urls in sources.values() for name in urls}
    problems = []
    for file, pyproject in pyprojects.items():
        for name, url in sources[file].items():
            version = str(parse_wheel_filename(url.rsplit("/", 1)[1])[1])
            entry = locked.get(name, {})
            if _table(entry, "source").get("url") != url:
                problems.append(f"{file}: {name}'s url is not the one in uv.lock")
            elif entry.get("version") != version:
                problems.append(
                    f"uv.lock: {name} is {entry.get('version')}, its url {version}"
                )
        for requirement in _requirements(pyproject):
            name = canonicalize_name(requirement.name)
            if name not in shared:
                continue
            version = str(locked.get(name, {}).get("version"))
            if str(requirement.specifier) != f"=={version}":
                problems.append(
                    f"{file}: {requirement} should be =={version}, as in uv.lock"
                )
    return problems


def npm_problems(package: Table, package_lock: Table) -> list[str]:
    """Return each url dependency of `web/package.json` its lock does not match."""
    problems = []
    for group in ("dependencies", "devDependencies"):
        for name, url in _table(package, group).items():
            if not str(url).startswith("https://"):
                continue
            stated = _table(package_lock, "packages", "", group).get(name)
            resolved = _table(package_lock, "packages", f"node_modules/{name}").get(
                "resolved"
            )
            if not url == stated == resolved:
                problems.append(
                    f"web/package.json: {name}'s url is not the one in "
                    "web/package-lock.json"
                )
    return problems


def check_shared_pins(root: Path) -> None:
    """Exit listing every shared package pin under `root` that disagrees."""
    files = [root / "pyproject.toml", *sorted(root.glob("packages/*/pyproject.toml"))]
    pyprojects = {
        str(path.relative_to(root)): tomllib.loads(path.read_text(encoding="utf-8"))
        for path in files
    }
    uv_lock = tomllib.loads((root / "uv.lock").read_text(encoding="utf-8"))
    package, package_lock = (
        json.loads((root / "web" / name).read_text(encoding="utf-8"))
        for name in ("package.json", "package-lock.json")
    )
    problems = [
        *python_problems(pyprojects, uv_lock),
        *npm_problems(package, package_lock),
    ]
    if problems:
        raise SystemExit("shared package pins disagree:\n" + "\n".join(problems))
