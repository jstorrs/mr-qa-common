import re

import mrqa_report_kit as kit


def test_each_field_sets_its_own_rc_params() -> None:
    theme = kit.Theme(
        cmap="viridis",
        accent="#000001",
        secondary="#000002",
        overlay="#000003",
        ink="#000004",
        muted="#000005",
        rule="#000006",
        grid="#000007",
        font_family="serif",
        font_size=9,
    )
    assert theme.rc_params() == {
        "image.cmap": "viridis",
        "axes.prop_cycle": "cycler(color=['#000001', '#000002'])",
        "axes.edgecolor": "#000006",
        "axes.labelcolor": "#000004",
        "text.color": "#000004",
        "xtick.color": "#000005",
        "ytick.color": "#000005",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "grid.color": "#000007",
        "legend.frameon": False,
        "font.family": "serif",
        "font.size": 9,
    }


def test_the_font_is_left_to_matplotlib_by_default() -> None:
    assert not {"font.family", "font.size"} & kit.Theme().rc_params().keys()


def test_the_defaults_are_the_stylesheets_light_colors() -> None:
    light = re.search(r":root\s*\{([^}]*)\}", kit.stylesheet(""))
    assert light is not None
    tokens = dict(re.findall(r"(--[\w-]+):\s*([^;]+);", light[1]))
    theme = kit.Theme()
    assert {
        "--accent": theme.accent,
        "--ink": theme.ink,
        "--ink-3": theme.muted,
        "--rule-2": theme.rule,
        "--rule": theme.grid,
    }.items() <= tokens.items()
