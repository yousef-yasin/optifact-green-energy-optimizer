"""Conservative mission draft extraction; never submits or invents a mission.

The existing solver contract cannot represent arbitrary new orders or horizons.
This draft is therefore an integration proposal, not a MissionConfig.
"""
from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class MissionEvidence(BaseModel):
    """A candidate interpretation linked to the exact text that suggested it."""
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
    kind: Literal["objective", "mandatory_constraint", "preference", "time_reference"]
    value: str
    source_text: str
    requires_confirmation: bool = True


class MissionDraft(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
    request: str
    quantity_units: int | None = Field(default=None, gt=0)
    objectives: list[Literal["energy", "cost", "waste", "peak"]] = Field(default_factory=list)
    evidence: list[MissionEvidence] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    unsupported_details: list[str] = Field(default_factory=list)


class MissionText(BaseModel):
    request: str = Field(min_length=1, max_length=4000)

    @field_validator("request")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("request must not be blank")
        return value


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
    evidence = []
    # Retain original phrases; keyword matches indicate mentions, not instructions.
    for name, pattern in patterns.items():
        for match in re.finditer(pattern, text, re.IGNORECASE):
            evidence.append(MissionEvidence(kind="objective", value=name, source_text=match.group()))
    # Only explicit cues are classified. The complete clause remains visible for review.
    clauses = re.split(r"(?<=[.!?؟؛;\n])\s*|\s*,\s*|\s*،\s*", text)
    for clause in filter(None, (c.strip() for c in clauses)):
        mandatory = re.search(r"\b(?:must|mandatory|required|shall)\b|يجب|إلزامي|الزامي", clause, re.I)
        preference = re.search(r"\b(?:prefer|preferably|if possible|ideally)\b|يفضل|يفضّل|إن أمكن|اذا أمكن", clause, re.I)
        if mandatory and not preference:
            evidence.append(MissionEvidence(kind="mandatory_constraint", value=clause, source_text=clause))
        elif preference and not mandatory:
            evidence.append(MissionEvidence(kind="preference", value=clause, source_text=clause))
        for match in re.finditer(r"\b(?:today|tomorrow|tonight)\b|اليوم|غدا|غداً", clause, re.I):
            evidence.append(MissionEvidence(kind="time_reference", value=match.group(), source_text=match.group()))
    questions = []
    if quantity is None:
        questions.append("What quantity in units should be produced?")
    questions.extend(["Which factory and product or existing production orders does this request refer to?",
                      "What is the planning period and delivery deadline?",
                      "Which constraints are mandatory, and which are preferences?"])
    if not objectives:
        questions.append("Which objectives should be prioritized: energy, cost, waste, or peak usage?")
    if len(quantities) > 1:
        questions.append("Multiple quantities were found. Which quantity belongs to which order or product?")
    if any(e.kind == "time_reference" for e in evidence):
        questions.append("What exact date, time and timezone does the relative time reference mean?")
    return MissionDraft(request=text, quantity_units=quantity, objectives=objectives, evidence=evidence,
                        clarification_questions=questions,
                        unsupported_details=["Draft requires review and an agreed mapping to the solver contract."])
