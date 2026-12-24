# mr-qa-web-build

Build tooling for the fmri-qa and acr-mr-qa browser pages: single HTML files
that carry Pyodide, the Python packages they run, and the licences of all of it.

Run it from a project's root, where `web/build.json` says what each page carries.
[project.py](src/mrqa_web_build/project.py) describes that file.

| Command | What it does |
| --- | --- |
| `python -m mrqa_web_build vendor` | Fills `web/vendor/` with Pyodide, its packages and the wheels, each checked against its locked hash, and checks that every requirement is met |
| `python -m mrqa_web_build notices` | Writes `web/THIRD_PARTY_NOTICES.md`. `--check` fails if the committed file is stale. `--pins` checks only the versions of the npm packages, and needs nothing vendored or installed |
| `python -m mrqa_web_build pins` | Checks that every pin of a shared package, in each `pyproject.toml`, `uv.lock`, `web/package.json` and its lock, names the same release |
| `python -m mrqa_web_build fetch DIRECTORY NAME...` | Downloads wheels pinned in `uv.lock` |
| `python -m mrqa_web_build links SITE` | Checks that a built site's relative links resolve |
| `python -m mrqa_web_build site ROOT OUT` | Writes the GitHub Pages site: a copy of `ROOT` with the pages from `web/dist/` under `app/`, and a landing page for them |

The Vite half of the build is in [@mr-qa/web-kit](../web-kit/), under `build/`.
