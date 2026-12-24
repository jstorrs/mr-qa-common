"""The shared report parts are safe to inline and escape what they are given."""

import re
from importlib.metadata import requires

import mrqa_report_kit as kit
import pytest


def test_the_project_rules_follow_the_base_rules() -> None:
    css = kit.stylesheet(".mine{color:var(--ink)}")
    assert css.startswith(kit.stylesheet())
    assert css.endswith(".mine{color:var(--ink)}")


def test_a_stylesheet_that_would_close_its_element_is_refused() -> None:
    with pytest.raises(ValueError, match="style"):
        kit.stylesheet("body{} </STYLE><script>alert(1)</script>")


def test_the_script_makes_no_request_and_stores_nothing() -> None:
    script = kit.review_script()
    assert "</script" not in script.lower()
    for banned in ("fetch(", "XMLHttpRequest", "localStorage", "http:", "https:"):
        assert banned not in script


def test_the_base_stylesheet_keeps_to_the_system_font_and_its_tokens() -> None:
    css = kit.stylesheet()
    sizes = set(re.findall(r"font-size:\s*([0-9.]+)px", css))
    assert sizes <= {"30", "26", "20", "17", "15", "14", "12.5", "11.5"}
    assert "url(" not in css and "@import" not in css
    rest = re.sub(r":root\{[^}]*\}", "", css)
    assert set(re.findall(r"#[0-9a-fA-F]{3,8}\b", rest)) <= {"#fff"}


def test_the_print_choice_starts_on_the_full_report() -> None:
    controls = kit.controls()
    assert re.search(r"<input[^>]* checked> Full report", controls)
    assert re.search(r'<input[^>]* id="compact"> Summary', controls)


@pytest.mark.parametrize(
    "html",
    [
        kit.kv_row("<b>", '"x"'),
        kit.id_block([("<b>", '"x"')]),
        kit.nav_links([('#a"', "<b>")]),
        kit.figure("n", "<b>", '"x"', b"<svg/>", span="wide"),
    ],
)
def test_builders_escape_their_text(html: str) -> None:
    assert "<b>" not in html
    assert '"x"' not in html
    assert '#a""' not in html


def test_a_figure_links_to_itself_enlarged_and_back() -> None:
    html = kit.figure("signal", "Signal", "Mean signal.", b"<svg/>")
    assert '<figure class="fig" id="fig-signal">' in html
    assert 'href="#fig-signal"' in html and 'href="#plate-signal"' in html
    assert "data:image/svg+xml;base64,PHN2Zy8+" in html


def test_the_package_needs_nothing_else_installed() -> None:
    assert not requires("mr-qa-report-kit")
