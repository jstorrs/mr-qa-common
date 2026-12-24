"""The colors and font of a report's figures, as matplotlib settings.

The defaults repeat the light colors of the base stylesheet, so a figure looks
like part of its page. A project with figures of its own kind subclasses `Theme`
with the colors only those need, and a group rebrands by making its own.
"""

from dataclasses import dataclass
from typing import Any

__all__ = ["Theme"]


@dataclass(frozen=True, slots=True, kw_only=True)
class Theme:
    """Colors and font for a report's figures."""

    cmap: str = "gray"  # images
    accent: str = "#0b6787"  # page `--accent`; the first series
    secondary: str = "#eb6834"  # the second series
    overlay: str = "#eb6834"  # what is drawn on an image: ROIs, outlines, lines
    ink: str = "#12191e"  # page `--ink`; axis labels and text
    muted: str = "#51606a"  # page `--ink-3`; ticks and reference lines
    rule: str = "#b4c0c8"  # page `--rule-2`; axis edges
    grid: str = "#d3dadf"  # page `--rule`; grid lines
    font_family: str | None = None  # None keeps matplotlib's
    font_size: float | None = None  # points; None keeps matplotlib's

    def rc_params(self) -> dict[Any, object]:
        """Return the theme as matplotlib rcParams, for `matplotlib.rc_context`.

        The keys are typed `Any` because matplotlib types its own as a set of
        literals, and this package does not depend on matplotlib.
        """
        rc: dict[Any, object] = {
            "image.cmap": self.cmap,
            # As matplotlibrc writes a cycle, which needs no import of cycler.
            "axes.prop_cycle": f"cycler(color={[self.accent, self.secondary]!r})",
            "axes.edgecolor": self.rule,
            "axes.labelcolor": self.ink,
            "text.color": self.ink,
            "xtick.color": self.muted,
            "ytick.color": self.muted,
            "axes.spines.top": False,
            "axes.spines.right": False,
            "grid.color": self.grid,
            "legend.frameon": False,
        }
        if self.font_family is not None:
            rc["font.family"] = self.font_family
        if self.font_size is not None:
            rc["font.size"] = self.font_size
        return rc
