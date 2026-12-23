.PHONY: sync check fix
sync:
	uv sync --all-packages
check:
	uv run ruff format --check .
	uv run ruff check .
	uv run mypy
	uv run pyright
	uv run pytest
	cmp LICENSE packages/mr-qa-report-kit/LICENSE
fix:
	uv run ruff check --fix .
	uv run ruff format .
