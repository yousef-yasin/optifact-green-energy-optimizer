"""User-supplied factory data: round trip, import, rejection of bad data, and real use by a mission."""
import io

import pytest
from openpyxl import load_workbook

from agents.dataset_intake import DatasetRejected, check_dataset
from core.dataset_workbook import MAX_FILE_BYTES, WorkbookError, read_workbook, write_workbook

DEMO = "demo-plastics-plant"
URL = "/api/datasets"


@pytest.fixture()
def payload(demo_ds):
    return demo_ds.model_dump(mode="json")


def edited(demo_ds, change):  # noqa: ANN001, ANN201
    wb = load_workbook(io.BytesIO(write_workbook(demo_ds)))
    change(wb)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_workbook_round_trip_is_lossless(demo_ds):
    ds, warnings = check_dataset(read_workbook(write_workbook(demo_ds)), demo_ds.info.id)
    assert ds == demo_ds and warnings == []


def test_imported_workbook_drives_the_mission(api_client, demo_ds):
    content = edited(demo_ds, lambda wb: (wb["orders"].__setitem__("D2", 50000), wb["factory"].__setitem__("B2", "Judge plant")))
    r = api_client.post(f"{URL}/import", files={"file": ("judge.xlsx", content)}, data={"created_by": "judge"})
    assert r.status_code == 201, r.text
    ds_id = r.json()["dataset"]["id"]
    assert ds_id != DEMO and r.json()["dataset"]["name"] == "Judge plant"
    assert api_client.get(f"{URL}/{DEMO}").json()["orders"][0]["quantity_units"] == demo_ds.orders[0].quantity_units
    m = api_client.post("/api/missions", json={"dataset_id": ds_id, "run_async": False, "time_limit_s": 15}).json()
    detail = api_client.get(f"/api/missions/{m['id']}").json()
    assert detail["status"] == "AWAITING_APPROVAL", detail["error"]
    ops = api_client.get(f"/api/plans/{detail['active_plan_id']}").json()["plan"]["schedule"]["operations"]
    first = demo_ds.orders[0].id
    assert {o["quantity"] for o in ops if o["order_id"] == first} == {50000}
    assert [x["id"] for x in api_client.get("/api/missions", params={"dataset_id": ds_id}).json()] == [m["id"]]
    ov = api_client.get("/api/overview", params={"dataset_id": ds_id}).json()
    assert ov["factory"]["name"] == "Judge plant" and ov["latest_plan"]["mission_id"] == m["id"]
    audit = api_client.get("/api/audit").json()
    assert any(a["event"] == "DATASET_IMPORTED" and a["entity_id"] == ds_id and a["actor"] == "judge" for a in audit)


@pytest.mark.parametrize(("change", "message"), [
    (lambda d: d["orders"][1].update(quantity_units=-5), "orders row 2 (SO-102), quantity_units"),
    (lambda d: d["orders"][0].update(quantity_units=None), "orders row 1 (SO-101), quantity_units"),
    (lambda d: d["orders"][0].update(due_hour=2.0, release_hour=5.0), "due_hour must be after release_hour"),
    (lambda d: d["orders"][0].update(product_id="NOPE"), "unknown product NOPE"),
    (lambda d: d["orders"].append(d["orders"][0]), "duplicate order ids"),
    (lambda d: d.update(orders=[]), "no order records"),
    (lambda d: d["tariff"].pop(0), "tariff gap"),
    (lambda d: d["machines"][0].update(nominal_kw=float("inf")), "finite"),
    (lambda d: d["info"].update(country_code="jordan"), "info.country_code"),
    (lambda d: d.pop("machines"), "machines"),
    (lambda d: d.update(orders="x"), "orders"),
])
def test_invalid_data_is_rejected_with_the_place_and_reason(payload, change, message):
    change(payload)
    with pytest.raises(DatasetRejected) as exc:
        check_dataset(payload, "DS-test")
    assert message in str(exc.value)


def test_rejected_data_is_not_stored(api_client, payload):
    before = api_client.get(URL).json()
    payload["orders"][0]["quantity_units"] = 0
    payload["orders"][1]["due_hour"] = -1
    r = api_client.post(URL, json={"dataset": payload, "created_by": "judge"})
    assert r.status_code == 422
    assert "SO-101" in r.json()["detail"] and "SO-102" in r.json()["detail"], "all problems are reported at once"
    assert api_client.get(URL).json() == before


@pytest.mark.parametrize(("content", "message"), [
    (b"not a workbook", "not a readable"), (b"x" * (MAX_FILE_BYTES + 1), "larger than"), (b"", "not a readable")], ids=["text", "too-large", "empty"])
def test_unreadable_files(api_client, content, message):
    r = api_client.post(f"{URL}/import", files={"file": ("x.xlsx", content)})
    assert r.status_code == 422 and message in r.json()["detail"]


def test_workbook_reports_missing_sheets_and_misspelled_columns(demo_ds):
    def change(wb):  # noqa: ANN001, ANN202
        del wb["machines"]
        wb["orders"]["F1"] = "due_hours"
    with pytest.raises(WorkbookError) as exc:
        read_workbook(edited(demo_ds, change))
    text = str(exc.value)
    assert "'machines' is missing" in text and "unknown column 'due_hours'" in text and "'due_hour' is missing" in text


def test_text_starting_with_equals_is_not_a_formula(demo_ds):
    ds = demo_ds.model_copy(deep=True)
    ds.orders[0].customer = "=1+1"
    assert read_workbook(write_workbook(ds))["orders"][0]["customer"] == "=1+1"


def test_unknown_plant(api_client):
    assert api_client.get(f"{URL}/DS-none/workbook.xlsx").status_code == 404
    assert api_client.get("/api/overview", params={"dataset_id": "DS-none"}).status_code == 404
    assert api_client.get("/api/missions", params={"dataset_id": "DS-none"}).json() == []
