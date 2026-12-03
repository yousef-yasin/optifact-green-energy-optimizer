"""Export or verify the OPTIFACT API contract (contracts/openapi.json + contracts/schemas/).

    backend\\.venv\\Scripts\\python.exe scripts\\export_contracts.py          # regenerate
    backend\\.venv\\Scripts\\python.exe scripts\\export_contracts.py --check  # verify, exit 1 on drift

Generation is pure: it builds the FastAPI app and Pydantic schemas in memory and
never touches the database or any network service.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
# Keep generation side-effect free and independent of local configuration.
os.environ.setdefault("OPTIFACT_LLM_MODE", "off")

from app.config import ROOT as APP_ROOT  # noqa: E402
from app.contracts import check_contracts, write_contracts  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="verify committed contracts; do not write")
    args = ap.parse_args()
    if args.check:
        problems = check_contracts()
        for p in problems:
            print(f"CONTRACT DRIFT: {p}")
        if problems:
            print("Run scripts/export_contracts.py, review the diff, and commit it.")
            return 1
        print("Contracts are up to date.")
        return 0
    for path in write_contracts():
        print(f"wrote {path.relative_to(APP_ROOT).as_posix()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
