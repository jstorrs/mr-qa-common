"""The installed version of a distribution, for a page or report to show."""

from importlib.metadata import PackageNotFoundError, version

__all__ = ["installed_version"]


def installed_version(distribution: str) -> str:
    """Return a distribution's version, "unknown" from a bare source tree."""
    try:
        return version(distribution)
    except PackageNotFoundError:
        return "unknown"
