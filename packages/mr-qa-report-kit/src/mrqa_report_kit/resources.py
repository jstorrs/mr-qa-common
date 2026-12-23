"""The packaged stylesheet, print controls and review script.

Everything is read through `importlib.resources`, so a zipped or frozen install
resolves like an unpacked one.
"""

from importlib.resources import files

__all__ = ["controls", "review_script", "stylesheet"]


def _read(name: str) -> str:
    return files(__package__).joinpath("assets", name).read_text(encoding="utf-8")


def _inline(text: str, tag: str) -> str:
    """Return `text`, refusing one that would close the element it goes in."""
    if f"</{tag}" in text.lower():
        raise ValueError(f"text for a <{tag}> element must not contain </{tag}")
    return text


def stylesheet(extension: str = "") -> str:
    """Return the CSS for a page's `<style>` element.

    `extension` holds the project's own rules. They follow the base rules, so
    they win at equal specificity. Raises `ValueError` if the text would close
    the element early.
    """
    return _inline(_read("report.css") + extension, "style")


def controls() -> str:
    """Return the print layout choice, to place before the page's `<main>`."""
    return _read("controls.html")


def review_script() -> str:
    """Return the inspector review code for a `<script>` at the end of the body.

    The page needs `controls()`, a `<main>` and an `<h2>` in each of its
    `main > section[id]` elements. Without scripts the page still reads and
    prints in full.
    """
    return _inline(_read("review.js"), "script")
