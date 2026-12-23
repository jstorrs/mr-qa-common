"""Check that every relative link in a built documentation site resolves.

`sphinx-build -W` fails on a reference it cannot resolve, but it only sees the
references written in the sources: not the links the theme, its templates and
the extensions write into the HTML around them. This walks the finished site
and follows every local link, which must land on a file inside the site.
"""

from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

__all__ = ["broken_links", "check_links"]

LINK_ATTRIBUTES = {"a": "href", "link": "href", "img": "src", "script": "src"}


class _Links(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.urls: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        url = dict(attrs).get(LINK_ATTRIBUTES.get(tag, ""))
        if url:
            self.urls.append(url)


def _resolves(site: Path, page: Path, url: str) -> bool:
    parts = urlsplit(url)
    if parts.scheme or parts.netloc or not parts.path:
        return True  # External, mailto:, or a fragment on this page.
    path = unquote(parts.path)
    if path.startswith("/"):
        return False  # Sphinx never writes one, and it breaks under a subpath.
    target = (page.parent / path).resolve()
    if target.is_dir():
        target /= "index.html"
    return target.is_relative_to(site.resolve()) and target.is_file()


def broken_links(site: Path) -> list[str]:
    """Return "page: url" for every local link under `site` that does not resolve."""
    broken = []
    for page in sorted(site.rglob("*.html")):
        parser = _Links()
        parser.feed(page.read_text(encoding="utf-8"))
        broken += [
            f"{page.relative_to(site)}: {url}"
            for url in parser.urls
            if not _resolves(site, page, url)
        ]
    return broken


def check_links(site: Path) -> None:
    """Exit naming every bad link, or when the site has no HTML pages."""
    if not any(site.rglob("*.html")):
        raise SystemExit(f"{site}: no HTML pages to check")
    if broken := broken_links(site):
        raise SystemExit("links that do not resolve:\n" + "\n".join(broken))
