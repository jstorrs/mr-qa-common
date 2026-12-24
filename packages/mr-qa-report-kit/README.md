# mr-qa-report-kit

What the fmri-qa and acr-mr-qa HTML reports have in common. It needs only the
Python standard library.

```python
import mrqa_report_kit as kit

kit.stylesheet(project_css)  # base rules, then the project's own
kit.controls()  # "Full report" or "Summary" print layout
kit.review_script()  # inspector review, finalized as a script-free copy
kit.figure("signal", "Signal", "Mean signal.", svg_bytes)
kit.Theme(accent="#8a1538").rc_params()  # figure colors, for matplotlib.rc_context
```

## What a page must provide

- `<style>` holding `stylesheet(...)`, `controls()` before `<main>`, and
  `<script>` holding `review_script()` at the end of the body.
- A `main > section[id]` for each part of the report, each with an `<h2>`. The
  review adds a remarks box to every one.

The summary layout leaves out the sections with ids `figures`, `methods`,
`acquisition` and `provenance` when printing. Mark other text `full-only` or
`summary-only` to choose where it prints. The layout works without scripts.
