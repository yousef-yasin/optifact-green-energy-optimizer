"""Verify optional local-model extraction/highlights without running any mission."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from agents.llm import llm_status, phrase_with_llm
from agents.mission_interpreter import interpret_mission


def main():
    status = llm_status()
    if not status["available"]:
        raise SystemExit(status["detail"])
    draft = interpret_mission("Order SO-101 must start after hour 2. Must avoid peak hours.", use_llm=True)
    briefing = ("All figures use synthetic data. Energy is 100 kWh. "
                "Electricity cost is 12 JOD. Approval is required before execution.")
    result = phrase_with_llm({"energy": 100, "cost": 12}, briefing)
    assert briefing in result["text"]
    assert all(e.source_text in draft.request and e.requires_confirmation for e in draft.evidence)
    proof = {"status": status, "draft": draft.model_dump(), "explanation": result}
    (ROOT / "artifacts" / "ollama_verification.json").write_text(json.dumps(proof, indent=2), encoding="utf-8")
    print(draft.provider, draft.provider_detail)
    print(result["source"], result["detail"])
    if draft.provider != "ollama" or result["source"] != "llm":
        raise SystemExit("Fallback is safe, but this run did not verify both live-model paths.")


if __name__ == "__main__":
    main()
