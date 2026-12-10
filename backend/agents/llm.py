"""Optional local LLM (Ollama) with strict numeric grounding.

The LLM is only ever asked to *phrase* an explanation from a fact sheet that was
computed deterministically. Every number in its answer must appear in the fact
sheet (after rounding); otherwise the answer is discarded and the deterministic
text is used. The LLM never produces or alters solver results.
"""
from __future__ import annotations

import re
from typing import Any

import httpx

from app.config import settings

NUM_RE = re.compile(r"(?<![A-Za-z])-?\d[\d,]*\.?\d*")


def llm_status() -> dict[str, Any]:
    if settings.llm_mode.lower() == "off":
        return {"mode": "off", "available": False, "model": None, "detail": "LLM disabled by configuration"}
    try:
        r = httpx.get(f"{settings.ollama_url}/api/tags", timeout=2.0)
        r.raise_for_status()
        names = [m.get("name") for m in r.json().get("models", [])]
        ok = settings.ollama_model in names or f"{settings.ollama_model}:latest" in names
        return {"mode": settings.llm_mode, "available": ok, "model": settings.ollama_model,
                "installed_models": names,
                "detail": "ready" if ok else f"Ollama reachable but model '{settings.ollama_model}' not pulled"}
    except Exception as exc:  # noqa: BLE001
        return {"mode": settings.llm_mode, "available": False, "model": settings.ollama_model,
                "detail": f"Ollama not reachable ({type(exc).__name__}); deterministic fallback in use"}


def _numbers(text: str) -> list[float]:
    out = []
    for m in NUM_RE.findall(text):
        try:
            out.append(float(m.replace(",", "").rstrip(".")))
        except ValueError:
            pass
    return out


def grounded(text: str, facts: dict[str, Any]) -> tuple[bool, list[float]]:
    allowed: set[float] = set()

    def collect(v: Any) -> None:
        if isinstance(v, bool):
            return
        if isinstance(v, (int, float)):
            for nd in (0, 1, 2, 3):
                allowed.add(round(float(v), nd))
        elif isinstance(v, dict):
            for x in v.values():
                collect(x)
        elif isinstance(v, (list, tuple)):
            for x in v:
                collect(x)
        elif isinstance(v, str):
            for n in _numbers(v):
                collect(n)

    collect(facts)
    bad = []
    for n in _numbers(text):
        if not any(abs(n - a) <= max(0.006, 0.0005 * abs(a)) for a in allowed):
            bad.append(n)
    return (not bad), bad


def phrase_with_llm(facts: dict[str, Any], deterministic_text: str) -> dict[str, Any]:
    """Return {'text', 'source', 'model', 'rejected_numbers'}; never raises."""
    status = llm_status()
    if not status["available"]:
        return {"text": deterministic_text, "source": "deterministic", "model": None, "detail": status["detail"]}
    prompt = (
        "You are the Decision Explanation Agent of an industrial energy-optimisation tool. "
        "Rewrite the following verified briefing for a plant manager in at most 140 words. "
        "Use ONLY numbers that appear in the briefing, copied exactly. Do not add new facts, savings, "
        "or claims. Keep that the data is synthetic. Never treat lower cost as lower kWh.\n\n"
        f"BRIEFING:\n{deterministic_text}\n"
    )
    for attempt in range(2):
        try:
            r = httpx.post(f"{settings.ollama_url}/api/generate",
                           json={"model": settings.ollama_model, "prompt": prompt, "stream": False, "think": False,
                                 "options": {"temperature": 0.2, "num_predict": 400}},
                           timeout=settings.llm_timeout_s)
            r.raise_for_status()
            text = r.json().get("response", "").strip()
            text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
            break
        except (httpx.TimeoutException, httpx.NetworkError) as exc:
            if attempt == 0:
                continue
            return {"text": deterministic_text, "source": "deterministic", "model": None,
                    "detail": f"LLM call failed after retry ({type(exc).__name__}); deterministic fallback"}
        except Exception as exc:  # noqa: BLE001
            return {"text": deterministic_text, "source": "deterministic", "model": None,
                    "detail": f"LLM call failed ({type(exc).__name__}); deterministic fallback"}
    ok, bad = grounded(text, facts)
    if not ok or not text:
        return {"text": deterministic_text, "source": "deterministic", "model": settings.ollama_model,
                "detail": "LLM output rejected by numeric grounding check", "rejected_numbers": bad[:20]}
    # Numeric equality cannot establish that a qualitative claim is true. Until
    # claim-level verification exists, only an unchanged briefing is safe to show.
    if " ".join(text.split()) != " ".join(deterministic_text.split()):
        return {"text": deterministic_text, "source": "deterministic", "model": settings.ollama_model,
                "detail": "LLM rewrite not shown: semantic claims cannot yet be independently verified"}
    return {"text": text, "source": "llm", "model": settings.ollama_model,
            "detail": "LLM phrasing passed numeric grounding check"}
