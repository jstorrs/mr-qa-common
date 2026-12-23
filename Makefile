.PHONY: sync check web-check fix
sync:
	uv sync --all-packages --all-extras
check:
	uv run ruff format --check .
	uv run ruff check .
	uv run mypy
	uv run pyright
	uv run pytest
	cmp LICENSE packages/mr-qa-report-kit/LICENSE
	cmp LICENSE packages/mr-qa-scan-kit/LICENSE
	cmp LICENSE packages/mr-qa-phantom-kit/LICENSE
	cmp LICENSE packages/mr-qa-web-build/LICENSE
web-check:
	npm run build
	npm run check
	npm test
	cmp LICENSE packages/web-kit/LICENSE
fix:
	uv run ruff check --fix .
	uv run ruff format .
