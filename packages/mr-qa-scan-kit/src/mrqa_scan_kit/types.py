"""The sidecar type and the option sets an import takes."""

from collections.abc import Mapping
from typing import Literal, get_args

__all__ = [
    "ANONYMIZE_MODES",
    "NAME_STYLES",
    "Anonymize",
    "NameStyle",
    "Sidecar",
]

# A BIDS sidecar as `json.loads` returns it. An external tool writes it, so
# nothing here assumes a field has its usual type.
Sidecar = Mapping[str, object]

# How much of the DICOM identity dcm2niix keeps in the BIDS sidecar it writes
# (`convert.flags`). "pii" strips the patient and keeps the dates, which a QA
# import wants: `convert.naming` builds the file name from the series'
# acquisition date and time, and "all" throws that date away. Named here instead
# of using dcm2niix's own `-ba o/y/n` so the choice reads as what it means.
#: Sidecar anonymization level: ``"pii"`` (strip the patient, keep the dates),
#: ``"all"`` or ``"none"``.
Anonymize = Literal["pii", "all", "none"]
#: Every `Anonymize` level, as a tuple.
ANONYMIZE_MODES: tuple[Anonymize, ...] = get_args(Anonymize)

# Which name an imported series is filed under: the one `convert.naming` builds
# from the sidecar, or whatever dcm2niix's own `-f` template produced.
#: How an imported series is named: ``"qa"`` (date, time, series, description) or
#: ``"dcm2niix"``.
NameStyle = Literal["qa", "dcm2niix"]
#: Every `NameStyle`, as a tuple.
NAME_STYLES: tuple[NameStyle, ...] = get_args(NameStyle)
