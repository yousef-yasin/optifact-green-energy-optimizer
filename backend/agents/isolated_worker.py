"""Subprocess entry point for explicitly registered, side-effect-free tools."""
from __future__ import annotations

import json
import sys

from .data_quality import inspect_payload

PURE_TOOLS = {"inspect_record_schemas": inspect_payload}


def main() -> None:
    request = json.load(sys.stdin)
    tool = PURE_TOOLS.get(request["tool"])
    if tool is None:
        raise ValueError("Tool is not registered for isolated execution")
    result = tool(request["payload"])
    json.dump(result, sys.stdout, ensure_ascii=True, allow_nan=False)


if __name__ == "__main__":
    main()
