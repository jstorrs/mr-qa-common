"""Fill `web/vendor/` with everything the browser pages inline, verified.

Each page boots Pyodide offline, so every byte it runs is embedded in it:
Pyodide's runtime, the Pyodide packages it needs, the wheels Pyodide's lock
lacks and the project's own wheels, as `web/build.json` lists them
(`mrqa_web_build.project`). This collects them into `web/vendor/` and writes
`web/vendor/manifest.json`, which the page's build
(`@mr-qa/web-kit/build/pyodide.mjs`) reads to inline them in order. An asset's
`pages` names the pages that carry it.

- The runtime is copied from the `pyodide` npm package in `web/node_modules`,
  so its version is the one `web/package.json` pins. The lock is written
  without the `excluded` packages (`lock_without`), so Pyodide never asks for one.
- The Pyodide packages are the dependency closure of each page's `roots` in that
  package's `pyodide-lock.json`, less `excluded`, downloaded from the matching
  CDN release and checked against the lock's sha256.
- The `locked` wheels are the ones `uv.lock` pins, checked against their hashes
  there.
- The `workspace` wheels are built with `uv build`.

Finally every wheel that is not a Pyodide package must have each of its
`Requires-Dist` met, as Pyodide would evaluate the markers, by a vendored
wheel or a package in the closure: the page unpacks them without a resolver.
No vendored wheel, a Pyodide package included, may require an `excluded` one.

Downloads are cached: a file already present with the right hash is kept.
"""

import hashlib
import json
import shutil
import subprocess
import sys
import tomllib
import urllib.request
from collections.abc import Iterable, Mapping, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import asdict, dataclass
from email.parser import HeaderParser
from pathlib import Path
from typing import Literal, cast
from zipfile import ZipFile

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

from .project import Project

__all__ = [
    "Asset",
    "closure",
    "emscripten_environment",
    "excluded_requirements",
    "fetch_locked_wheel",
    "lock_without",
    "locked_wheel",
    "metadata_path",
    "package_pages",
    "requires_dist",
    "unmet_requirements",
    "vendor",
]

# The runtime files `loadPyodide` reads, and whether the page stores each
# gzipped. A zip or wheel is already compressed; gzipping it gains nothing.
# pyodide.asm.mjs is not one: Vite bundles it into the worker from
# node_modules (`classicPyodideAsm` in @mr-qa/web-kit/build/pyodide.mjs).
CORE_FILES = {
    "pyodide.asm.wasm": True,
    "python_stdlib.zip": False,
    "pyodide-lock.json": True,
}

type Kind = Literal["pyodide-core", "pyodide-package", "wheel"]


@dataclass(frozen=True, slots=True)
class Asset:
    """One file a page inlines: `name` is what Pyodide requests it by."""

    name: str
    file: str  # relative to web/vendor
    sha256: str
    kind: Kind
    gzip: bool
    pages: tuple[str, ...]  # the pages that carry it, by name


def _one[T](items: Iterable[T], what: str) -> T:
    """Return the only item; a `ValueError` naming `what` and the count otherwise."""
    found = list(items)
    if len(found) != 1:
        raise ValueError(f"expected exactly one {what}, found {len(found)}")
    return found[0]


def closure(
    lock: Mapping[str, Mapping[str, object]],
    roots: Iterable[str],
    excluded: AbstractSet[str] = frozenset(),
) -> list[str]:
    """Return the lock's packages `roots` need, each after its dependencies.

    `lock` is `pyodide-lock.json`'s `packages`, keyed by normalized name.
    A package in `excluded` (normalized names) is left out with what only it
    brings. Raises `KeyError` naming a package the lock does not have.
    """
    seen: list[str] = []

    def visit(name: str) -> None:
        key = canonicalize_name(name)
        if key in seen or key in excluded:
            return
        if key not in lock:
            raise KeyError(f"{key} is not in pyodide-lock.json")
        for dep in cast("list[str]", lock[key]["depends"]):
            visit(dep)
        seen.append(key)

    for root in roots:
        visit(root)
    return seen


def lock_without(
    lock_file: Mapping[str, object], excluded: AbstractSet[str]
) -> dict[str, object]:
    """Return `pyodide-lock.json` without the `excluded` packages.

    They leave both `packages` and every entry's `depends`: `loadPackage`
    resolves `depends` from the lock, so a package left out of the closure must
    leave the lock too, or it is requested (and refused: the page has no such
    file).
    """
    packages = cast("Mapping[str, Mapping[str, object]]", lock_file["packages"])
    kept = {
        name: {
            **entry,
            "depends": [
                d
                for d in cast("list[str]", entry["depends"])
                if canonicalize_name(d) not in excluded
            ],
        }
        for name, entry in packages.items()
        if name not in excluded
    }
    return {**lock_file, "packages": kept}


def emscripten_environment(python: str, platform: str) -> dict[str, str]:
    """Return the marker environment of Pyodide's interpreter.

    `python` is the lock's `info.python` (e.g. "3.14.2") and `platform` its
    `info.platform` (e.g. "emscripten_5_0_3"). `extra` is empty: no wheel is
    installed with an extra.
    """
    major, minor, *_ = python.split(".")
    release = platform.removeprefix("emscripten_").replace("_", ".")
    return {
        "implementation_name": "cpython",
        "implementation_version": python,
        "os_name": "posix",
        "platform_machine": "wasm32",
        "platform_python_implementation": "CPython",
        "platform_release": release,
        "platform_system": "Emscripten",
        "platform_version": "#1",
        "python_full_version": python,
        "python_version": f"{major}.{minor}",
        "sys_platform": "emscripten",
        "extra": "",
    }


def requires_dist(metadata: str) -> list[Requirement]:
    """Return the `Requires-Dist` entries of a wheel's METADATA text."""
    message = HeaderParser().parsestr(metadata)
    return [Requirement(r) for r in message.get_all("Requires-Dist") or []]


def unmet_requirements(
    requirements: Iterable[Requirement],
    available: Mapping[str, str],
    environment: Mapping[str, str],
) -> list[str]:
    """Return each requirement that applies in `environment` and is not met.

    `available` maps a normalized distribution name to its version. A
    requirement whose marker is false in `environment` does not apply.
    """
    unmet = []
    for req in requirements:
        if req.marker is not None and not req.marker.evaluate(dict(environment)):
            continue
        version = available.get(canonicalize_name(req.name))
        if version is None:
            unmet.append(f"{req} (not vendored)")
        elif not req.specifier.contains(version, prereleases=True):
            unmet.append(f"{req} (vendored {version})")
    return unmet


def excluded_requirements(
    requirements: Iterable[Requirement],
    excluded: AbstractSet[str],
    environment: Mapping[str, str],
) -> list[str]:
    """Return each requirement that applies in `environment` and is `excluded`."""
    return [
        str(req)
        for req in requirements
        if canonicalize_name(req.name) in excluded
        and (req.marker is None or req.marker.evaluate(dict(environment)))
    ]


def locked_wheel(uv_lock: Mapping[str, object], name: str) -> tuple[str, str]:
    """Return the url and sha256 of the one wheel `uv.lock` pins for `name`."""
    packages = cast("list[dict[str, object]]", uv_lock["package"])
    package = _one((p for p in packages if p["name"] == name), f"{name} in uv.lock")
    wheel = _one(
        cast("list[dict[str, str]]", package["wheels"]), f"{name} wheel in uv.lock"
    )
    algorithm, _, digest = wheel["hash"].partition(":")
    if algorithm != "sha256":
        raise ValueError(f"{name}'s wheel hash is {algorithm}, not sha256")
    return wheel["url"], digest


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _download(url: str, target: Path, sha256: str) -> None:
    """Fetch `url` to `target` unless it is there with `sha256`; verify it."""
    if target.exists() and _sha256(target) == sha256:
        return
    sys.stderr.write(f"downloading {url}\n")
    partial = target.with_name(target.name + ".part")
    with urllib.request.urlopen(url, timeout=60) as response, partial.open("wb") as f:  # noqa: S310 - fixed https URLs
        shutil.copyfileobj(response, f)
    if (actual := _sha256(partial)) != sha256:
        partial.unlink()
        raise SystemExit(f"{url}: sha256 {actual}, expected {sha256}")
    partial.replace(target)


def fetch_locked_wheel(root: Path, name: str, out: Path) -> tuple[Path, str]:
    """Fetch the wheel `root`'s `uv.lock` pins for `name` into `out`, with its hash."""
    uv_lock = tomllib.loads((root / "uv.lock").read_text())
    url, sha256 = locked_wheel(uv_lock, name)
    wheel = out / url.rsplit("/", 1)[1]
    _download(url, wheel, sha256)
    return wheel, sha256


def metadata_path(names: Iterable[str], wheel: str) -> str:
    """Return the path of a wheel's own METADATA among its archive `names`.

    It is the top-level dist-info's; a wheel that vendors others (setuptools
    does) nests theirs deeper. A `ValueError` names `wheel` unless there is one.
    """
    found = (
        n for n in names if n.endswith(".dist-info/METADATA") and n.count("/") == 1
    )
    return _one(found, f"top-level METADATA in {wheel}")


def _metadata(wheel: Path) -> str:
    with ZipFile(wheel) as z:
        return z.read(metadata_path(z.namelist(), wheel.name)).decode("utf-8")


def _pinned_pyodide(project: Project) -> str:
    pinned = json.loads((project.web / "package.json").read_text())["dependencies"][
        "pyodide"
    ]
    npm = project.node_modules / "pyodide" / "package.json"
    installed = json.loads(npm.read_text())["version"]
    if installed != pinned:
        raise SystemExit(
            f"web/node_modules has pyodide {installed}, web/package.json pins "
            f"{pinned}; run `npm --prefix web ci`"
        )
    return str(pinned)


def _core(project: Project, lock_file: Mapping[str, object]) -> list[Asset]:
    out = project.vendor / "pyodide"
    out.mkdir(parents=True, exist_ok=True)
    assets = []
    for name, gz in CORE_FILES.items():
        if name == "pyodide-lock.json":
            text = json.dumps(
                lock_without(lock_file, project.excluded), separators=(",", ":")
            )
            (out / name).write_text(text, encoding="utf-8")
        else:
            shutil.copyfile(project.node_modules / "pyodide" / name, out / name)
        assets.append(
            Asset(
                name,
                f"pyodide/{name}",
                _sha256(out / name),
                "pyodide-core",
                gz,
                tuple(p.name for p in project.pages),
            )
        )
    return assets


def package_pages(
    project: Project, lock: Mapping[str, Mapping[str, object]]
) -> dict[str, tuple[str, ...]]:
    """Map each Pyodide package the pages carry to those pages, in load order.

    Raises `ValueError` when a page needs a package the first one lacks: the
    first page's closure sets the order.
    """
    main, *others = project.pages
    carried = {p.name: set(closure(lock, p.roots, project.excluded)) for p in others}
    order = closure(lock, main.roots, project.excluded)
    for page, names in carried.items():
        if missing := sorted(names - set(order)):
            raise ValueError(
                f"page {page} needs {', '.join(missing)}, which page {main.name} "
                "does not carry"
            )
    return {
        name: (main.name, *(p for p, names in carried.items() if name in names))
        for name in order
    }


def _packages(
    project: Project, lock: Mapping[str, Mapping[str, object]], version: str
) -> list[Asset]:
    out = project.vendor / "packages"
    out.mkdir(parents=True, exist_ok=True)
    cdn = f"https://cdn.jsdelivr.net/pyodide/v{version}/full/"
    assets = []
    for name, pages in package_pages(project, lock).items():
        file_name, sha256 = str(lock[name]["file_name"]), str(lock[name]["sha256"])
        _download(cdn + file_name, out / file_name, sha256)
        assets.append(
            Asset(
                file_name,
                f"packages/{file_name}",
                sha256,
                "pyodide-package",
                False,
                pages,
            )
        )
    return assets


def _wheels(project: Project) -> list[Asset]:
    out = project.vendor / "wheels"
    out.mkdir(parents=True, exist_ok=True)
    assets = []
    for name in project.locked:
        pages = tuple(p.name for p in project.pages if name in p.locked)
        wheel, sha256 = fetch_locked_wheel(project.root, name, out)
        file = wheel.name
        assets.append(Asset(file, f"wheels/{file}", sha256, "wheel", False, pages))
    for package in project.workspace:
        pages = tuple(p.name for p in project.pages if package in p.workspace)
        pattern = f"{package.replace('-', '_')}-*.whl"
        for stale in out.glob(pattern):
            stale.unlink()
        subprocess.run(  # noqa: S603 - fixed arguments
            ["uv", "build", "--wheel", "--package", package, "-o", str(out), "-q"],  # noqa: S607 - uv on PATH
            check=True,
            cwd=project.root,
        )
        wheel = _one(out.glob(pattern), f"{pattern} in {out}")
        assets.append(
            Asset(
                wheel.name,
                f"wheels/{wheel.name}",
                _sha256(wheel),
                "wheel",
                False,
                pages,
            )
        )
    return assets


def _check_requirements(
    wheels: Sequence[Path],
    packages: Sequence[Path],
    lock: Mapping[str, Mapping[str, object]],
    info: Mapping[str, str],
    roots: Sequence[str],
    excluded: AbstractSet[str],
) -> dict[str, str]:
    """Fail unless every wheel's requirements are vendored; return their versions.

    `wheels` and `packages` are one page's, and `roots` its Pyodide packages.

    `packages` (the Pyodide ones) are checked only against `excluded`: Pyodide
    patches some requirements away (scikit-image's tifffile) without editing
    their metadata, so the rest of theirs need not be met.
    """
    available = {
        name: str(lock[name]["version"]) for name in closure(lock, roots, excluded)
    }
    metadata = {wheel: _metadata(wheel) for wheel in wheels}
    versions: dict[str, str] = {}
    for text in metadata.values():
        headers = HeaderParser().parsestr(text)
        versions[canonicalize_name(headers["Name"])] = headers["Version"]
    available |= versions
    environment = emscripten_environment(info["python"], info["platform"])
    # A requirement on an excluded package is reported once, as excluded.
    kept = {
        wheel: [
            r for r in requires_dist(text) if canonicalize_name(r.name) not in excluded
        ]
        for wheel, text in metadata.items()
    }
    problems = [
        f"{wheel.name}: {unmet}"
        for wheel, requirements in kept.items()
        for unmet in unmet_requirements(requirements, available, environment)
    ] + [
        f"{package.name}: {req} (excluded in web/build.json)"
        for package in [*packages, *wheels]
        for req in excluded_requirements(
            requires_dist(_metadata(package)), excluded, environment
        )
    ]
    if problems:
        raise SystemExit(
            "requirements the page does not vendor:\n" + "\n".join(problems)
        )
    return versions


def vendor(project: Project) -> None:
    """Fill web/vendor and write its manifest."""
    npm = project.node_modules / "pyodide"
    if not npm.is_dir():
        raise SystemExit(
            "web/node_modules/pyodide is missing; run `npm --prefix web ci`"
        )
    version = _pinned_pyodide(project)
    lock_file = json.loads((npm / "pyodide-lock.json").read_text())
    lock = lock_file["packages"]
    assets = [
        *_core(project, lock_file),
        *_packages(project, lock, version),
        *_wheels(project),
    ]
    versions: dict[str, dict[str, str]] = {}
    for page in project.pages:
        carried = [a for a in assets if page.name in a.pages]
        found = _check_requirements(
            [project.vendor / a.file for a in carried if a.kind == "wheel"],
            [project.vendor / a.file for a in carried if a.kind == "pyodide-package"],
            lock,
            lock_file["info"],
            page.roots,
            project.excluded,
        )
        versions[page.name] = {
            name: found[canonicalize_name(name)] for name in page.workspace
        }
    manifest = {
        "pyodide": version,
        "assets": [asdict(a) for a in assets],
        "versions": versions,
    }
    (project.vendor / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    size = sum((project.vendor / a.file).stat().st_size for a in assets)
    sys.stderr.write(f"web/vendor: {len(assets)} assets, {size / 1e6:.1f} MB\n")
