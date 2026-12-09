"""Conservative mission draft extraction; never submits or invents a mission.

The existing solver contract cannot represent arbitrary new orders or horizons.
This draft is therefore an integration proposal, not a MissionConfig.
"""
from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field


class MissionDraft(BaseModel):
    request: str
    quantity_units: int | None = Field(default=None, gt=0)
    objectives: list[Literal["energy", "cost", "waste", "peak"]] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    unsupported_details: list[str] = Field(default_factory=list)


def interpret_mission(request: str) -> MissionDraft:
    """Extract only unambiguous supported phrases; retain the original for review."""
    text = request.strip()
    normalized = text.lower().translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
    quantities = re.findall(r"(?<![\d.])([1-9]\d*)\s*(?:units?\b|وحدة|وحدات)", normalized)
    quantity = int(quantities[0]) if len(quantities) == 1 else None
    patterns = {
        "energy": r"\b(?:energy|electricity consumption)\b|استهلاك الكهرباء|الطاقة",
        "cost": r"\b(?:cost|electricity bill)\b|التكلفة|تكلفة",
        "waste": r"\bwaste\b|الهدر|الفاقد",
        "peak": r"\b(?:peak|off-peak)\b|الذروة",
    }
    objectives = [name for name, pattern in patterns.items() if re.search(pattern, normalized)]
    questions = []
    if quantity is None:
        questions.append("What quantity in units should be produced?")
    questions.extend(["Which factory and product or existing production orders does this request refer to?",
                      "What is the planning period and delivery deadline?",
                      "Which constraints are mandatory, and which are preferences?"])
    if not objectives:
        questions.append("Which objectives should be prioritized: energy, cost, waste, or peak usage?")
    return MissionDraft(request=text, quantity_units=quantity, objectives=objectives,
                        clarification_questions=questions,
                        unsupported_details=["Draft requires review and an agreed mapping to the solver contract."])
