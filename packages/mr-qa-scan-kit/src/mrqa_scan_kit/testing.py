"""A stub dcm2niix, for tests of anything that runs an import."""

import stat
from collections.abc import Mapping
from pathlib import Path

__all__ = ["fake_dcm2niix_script"]


def fake_dcm2niix_script(
    directory: Path,
    outputs: Mapping[str, Mapping[str, object] | None],
    returncode: int = 0,
    name: str = "dcm2niix",
    *,
    suffix: str = ".nii.gz",
    companions: Mapping[str, bytes] | None = None,
) -> Path:
    """Write a stub dcm2niix into `directory`; return the executable's path.

    For each stem in `outputs`, the stub writes a NIfTI containing the stem, plus
    `<stem>.json` where a sidecar was given, into the directory named by `-o`.
    `companions` maps extra file names to their bytes. The stub prints dcm2niix's
    real banner line for the version parser and exits with `returncode`.
    """
    script = directory / name
    script.write_text(
        "#!/usr/bin/env python3\n"
        "import json, sys\n"
        "from pathlib import Path\n"
        f"outputs = {dict(outputs)!r}\n"
        f"companions = {dict(companions or {})!r}\n"
        f"suffix = {suffix!r}\n"
        "args = sys.argv[1:]\n"
        "out = Path(args[args.index('-o') + 1])\n"
        'print("Chris Rorden\'s dcm2niiX version v1.0.20260724 (JP2:OpenJPEG)")\n'
        "for stem, sidecar in outputs.items():\n"
        "    (out / f'{stem}{suffix}').write_bytes(stem.encode())\n"
        "    if sidecar is not None:\n"
        "        (out / f'{stem}.json').write_text(json.dumps(sidecar))\n"
        "for filename, content in companions.items():\n"
        "    (out / filename).write_bytes(content)\n"
        f"sys.exit({returncode})\n"
    )
    script.chmod(script.stat().st_mode | stat.S_IXUSR)
    return script
