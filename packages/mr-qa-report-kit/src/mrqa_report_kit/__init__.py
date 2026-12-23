"""The parts of a QA report that fmri-qa and acr-mr-qa have in common.

A report is one self-contained HTML file. This package supplies its base
stylesheet, the print layout choice, the inspector review script and small HTML
builders. Each project keeps its own page template, wording and figures.
"""

from .markup import escape, figure, id_block, kv_row, nav_links
from .resources import controls, review_script, stylesheet

__all__ = [
    "controls",
    "escape",
    "figure",
    "id_block",
    "kv_row",
    "nav_links",
    "review_script",
    "stylesheet",
]
