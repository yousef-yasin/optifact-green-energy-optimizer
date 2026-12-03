"""Generate and verify the committed API contract files.

contracts/openapi.json           - the live FastAPI OpenAPI document
contracts/schemas/<Name>.json    - standalone JSON Schemas (draft 2020-12) for schemas.CONTRACT_MODELS

Both are generated from code; the committed copies are the shared contract that
frontend and agent teams build against. Use scripts/export_contracts.py to write
them and ``--check`` (or tests/test_contracts.py) to verify they are current.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import TypeAdapter

from .config import ROOT
from .schemas import CONTRACT_MODELS, CONTRACT_VERSION

CONTRACTS_DIR = ROOT / "contracts"
OPENAPI_PATH = CONTRACTS_DIR / "openapi.json"
SCHEMAS_DIR = CONTRACTS_DIR / "schemas"
SCHEMA_SUFFIX = ".schema.json"
JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema"


def generate_openapi() -> dict[str, Any]:
    from .main import app  # imported lazily: building the app is only needed here

    app.openapi_schema = None  # never serve a stale cached document
    return app.openapi()


def generate_json_schemas() -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for name, (tp, mode) in CONTRACT_MODELS.items():
        schema = TypeAdapter(tp).json_schema(mode=mode, ref_template="#/$defs/{model}")
        schema.setdefault("title", name)
        out[name] = {"$schema": JSON_SCHEMA_DIALECT, "$id": f"{name}{SCHEMA_SUFFIX}",
                     "x-contract-version": CONTRACT_VERSION, "x-schema-mode": mode, **schema}
    return out


def dumps(doc: dict[str, Any]) -> str:
    """Canonical, diff-friendly serialisation used for every committed contract file."""
    return json.dumps(doc, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def write_contracts() -> list[Path]:
    SCHEMAS_DIR.mkdir(parents=True, exist_ok=True)
    written = [OPENAPI_PATH]
    OPENAPI_PATH.write_text(dumps(generate_openapi()), encoding="utf-8", newline="\n")
    schemas = generate_json_schemas()
    for stale in SCHEMAS_DIR.glob(f"*{SCHEMA_SUFFIX}"):
        if stale.name[: -len(SCHEMA_SUFFIX)] not in schemas:
            stale.unlink()
    for name, doc in schemas.items():
        path = SCHEMAS_DIR / f"{name}{SCHEMA_SUFFIX}"
        path.write_text(dumps(doc), encoding="utf-8", newline="\n")
        written.append(path)
    return written


def _load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def check_contracts() -> list[str]:
    """Return human-readable differences between generated and committed contracts ([] = in sync)."""
    problems: list[str] = []
    if not OPENAPI_PATH.exists():
        problems.append(f"missing {OPENAPI_PATH.relative_to(ROOT).as_posix()}")
    elif _load(OPENAPI_PATH) != generate_openapi():
        problems.append(f"{OPENAPI_PATH.relative_to(ROOT).as_posix()} is out of date")
    generated = generate_json_schemas()
    committed = {p.name[: -len(SCHEMA_SUFFIX)]: p for p in SCHEMAS_DIR.glob(f"*{SCHEMA_SUFFIX}")} \
        if SCHEMAS_DIR.exists() else {}
    for name in sorted(set(generated) - set(committed)):
        problems.append(f"missing contracts/schemas/{name}{SCHEMA_SUFFIX}")
    for name in sorted(set(committed) - set(generated)):
        problems.append(f"stale contracts/schemas/{name}{SCHEMA_SUFFIX} (model no longer exported)")
    for name in sorted(set(generated) & set(committed)):
        if _load(committed[name]) != generated[name]:
            problems.append(f"contracts/schemas/{name}{SCHEMA_SUFFIX} is out of date")
    return problems
