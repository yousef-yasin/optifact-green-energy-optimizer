import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_tmp = Path(tempfile.mkdtemp(prefix="optifact_test_"))
os.environ["OPTIFACT_DATABASE_URL"] = f"sqlite:///{(_tmp / 'test.db').as_posix()}"
os.environ["OPTIFACT_LLM_MODE"] = "off"
sys.path.insert(0, str(ROOT / "backend"))

import pytest  # noqa: E402

from core.dataset_io import load_dataset  # noqa: E402


@pytest.fixture(scope="session")
def demo_ds():
    return load_dataset(ROOT / "datasets" / "demo_factory")
