"""`python -m mrqa_web_build`, run from a project's root."""

import argparse
from collections.abc import Sequence
from pathlib import Path

from .links import check_links
from .notices import check_notices, check_pins, write_notices
from .pins import check_shared_pins
from .project import read_project
from .site import assemble
from .vendor import fetch_locked_wheel, vendor


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mrqa_web_build",
        description="Build tooling for the browser pages. Run it from the "
        "project's root.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("vendor", help="fill web/vendor with what the pages embed")
    notices = commands.add_parser(
        "notices", help="write web/THIRD_PARTY_NOTICES.md from web/vendor"
    )
    mode = notices.add_mutually_exclusive_group()
    mode.add_argument(
        "--check", action="store_true", help="fail if the committed file is stale"
    )
    mode.add_argument(
        "--pins",
        action="store_true",
        help="fail if the committed file does not name the versions web/package.json "
        "pins; needs neither web/vendor nor the npm install",
    )
    commands.add_parser(
        "pins", help="check that every pin of a shared package names the same release"
    )
    fetch = commands.add_parser(
        "fetch", help="download wheels pinned in uv.lock, checking their hashes"
    )
    fetch.add_argument("out", type=Path, metavar="DIRECTORY")
    fetch.add_argument("names", nargs="+", metavar="DISTRIBUTION")
    links = commands.add_parser(
        "links", help="check that a built site's relative links resolve"
    )
    links.add_argument("site", type=Path)
    site = commands.add_parser(
        "site", help="put web/dist's pages under app/ in a copy of a built site"
    )
    site.add_argument("root", type=Path, help="the site's root, such as built docs")
    site.add_argument("out", type=Path, help="the directory to write")
    return parser


def main(argv: Sequence[str] | None = None) -> None:
    """Run one command; exit with a message on a failure."""
    args = _parser().parse_args(argv)
    root = Path.cwd()
    match args.command:
        case "vendor":
            vendor(read_project(root))
        case "notices" if args.check:
            check_notices(read_project(root))
        case "notices" if args.pins:
            check_pins(read_project(root))
        case "notices":
            write_notices(read_project(root))
        case "pins":
            check_shared_pins(root)
        case "fetch":
            args.out.mkdir(parents=True, exist_ok=True)
            for name in args.names:
                fetch_locked_wheel(root, name, args.out)
        case "links":
            check_links(args.site)
        case "site":
            assemble(read_project(root), args.root, args.out)


if __name__ == "__main__":
    main()
