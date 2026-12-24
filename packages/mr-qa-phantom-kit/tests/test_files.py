import io
import zipfile

import numpy as np
import pytest
from mrqa_phantom_kit.files import stored, zip_files


def test_samples_are_rounded_and_clipped() -> None:
    samples = stored(np.array([-3.0, 1.6, 70000.0]))
    assert samples.tolist() == [0, 2, 65535]
    assert samples.dtype == np.dtype("<u2")


@pytest.mark.parametrize("compress", [True, False])
def test_the_same_files_give_the_same_zip(compress: bool) -> None:
    files = {"a.txt": b"a" * 1000, "b/c.txt": b"c"}
    archive = zip_files(files, compress=compress)
    assert archive == zip_files(files, compress=compress)
    assert (len(archive) < 1000) == compress
    with zipfile.ZipFile(io.BytesIO(archive)) as opened:
        assert {n: opened.read(n) for n in opened.namelist()} == files
