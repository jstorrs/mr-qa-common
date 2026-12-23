"""HTML builders for the pieces both reports print the same way.

Each is a pure function returning a string, and each escapes the text it takes.
"""

import html
from base64 import b64encode
from collections.abc import Iterable

__all__ = ["escape", "figure", "id_block", "kv_row", "nav_links"]


def escape(value: object) -> str:
    """Return `value` as text safe to put in an element or a quoted attribute."""
    return html.escape(str(value), quote=True)


def kv_row(label: str, value: object) -> str:
    """Return one row of a label and value table (`table.kv`)."""
    return f'<tr><th scope="row">{escape(label)}</th><td>{escape(value)}</td></tr>'


def id_block(rows: Iterable[tuple[str, object]]) -> str:
    """Return the masthead's label and value pairs, for its `dl.idblock`."""
    return "\n".join(
        f"<div><dt>{escape(label)}</dt><dd>{escape(value)}</dd></div>"
        for label, value in rows
    )


def nav_links(links: Iterable[tuple[str, str]]) -> str:
    """Return the section links, given each target (`#results`) and its label."""
    return "\n    ".join(
        f'<a href="{escape(href)}">{escape(label)}</a>' for href, label in links
    )


def figure(name: str, title: str, caption: str, svg: bytes, *, span: str = "") -> str:
    """Return one figure, embedded as a `data:` URI and enlarged by CSS alone.

    `name` becomes the element's id, `fig-<name>`. `span` is an extra class for
    a figure that takes more than one grid column.
    """
    name, title = escape(name), escape(title)
    classes = f"fig {escape(span)}" if span else "fig"
    src = "data:image/svg+xml;base64," + b64encode(svg).decode("ascii")
    return (
        f'<figure class="{classes}" id="fig-{name}">'
        f'<div class="plate" id="plate-{name}">'
        f'<a class="zoom" href="#fig-{name}" aria-label="Enlarge {title}">'
        f'<img src="{src}" alt="{title}"></a>'
        f'<a class="zoom close" href="#plate-{name}" aria-label="Close {title}"></a>'
        f"</div><figcaption><strong>{title}</strong>"
        f"<span>{escape(caption)}</span></figcaption></figure>"
    )
