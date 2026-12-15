"""The files handed to judges must exist, match the generator's promises and behave as the quick test says."""
import pytest
from pypdf import PdfReader

from app.config import ROOT
from agents.dataset_intake import DatasetRejected, check_dataset
from core.dataset_workbook import read_workbook

INPUTS = ROOT / "datasets" / "judge_inputs"


def load(name):  # noqa: ANN001, ANN201
    return check_dataset(read_workbook((INPUTS / name).read_bytes()), "DS-test")


def test_technical_description_has_two_pages():
    assert len(PdfReader(str(ROOT / "artifacts" / "OPTIFACT_Technical_Description.pdf")).pages) == 2


def test_judge_workbooks(demo_ds):
    same, warnings = load("1_demo_factory.xlsx")
    assert same.orders == demo_ds.orders and warnings == []
    changed, _ = load("2_changed_factory.xlsx")
    assert changed.orders[0].quantity_units == demo_ds.orders[0].quantity_units // 2
    with pytest.raises(DatasetRejected) as exc:
        load("3_invalid_factory.xlsx")
    assert "SO-101" in str(exc.value) and "SO-103" in str(exc.value)
