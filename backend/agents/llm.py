"""Optional Ollama selection of exact verified sentences; no generated claims.

The full deterministic briefing is always retained. Legacy unchanged responses
are accepted after numeric grounding; changed prose falls back to the briefing.
"""
from __future__ import annotations

import ctypes
import os
import re
import json
import sys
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


def free_ram_gb() -> float | None:
    """Physical memory available now; None when this system does not report it."""
    if sys.platform == "win32":
        class Status(ctypes.Structure):
            _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
                (n, ctypes.c_ulonglong) for n in ("total", "available", "page_total", "page_free", "virt", "virt_free", "ext")]
        st = Status()
        st.length = ctypes.sizeof(Status)
        return st.available / 2**30 if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)) else None
    try:
        return os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") / 2**30
    except (AttributeError, ValueError, OSError):
        return None


def _model_loaded() -> bool:
    try:
        return any(m.get("name") == settings.ollama_model
                   for m in httpx.get(f"{settings.ollama_url}/api/ps", timeout=2.0).json().get("models", []))
    except (httpx.HTTPError, ValueError):
        return False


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
    free = free_ram_gb()
    if free is not None and free < settings.ollama_min_free_ram_gb and not _model_loaded():
        return {"text": deterministic_text, "source": "deterministic", "model": None,
                "detail": f"LLM skipped: {free:.1f} GB of memory free, {settings.ollama_min_free_ram_gb:g} GB needed to load "
                          f"{settings.ollama_model}; deterministic fallback"}
    sentences = re.split(r"(?<=[.!?])\s+", deterministic_text.strip())
    selection_schema = {"type": "object", "properties": {
        "highlight_sentence_ids": {"type": "array", "minItems": 1, "maxItems": 3,
            "items": {"type": "integer", "minimum": 0, "maximum": len(sentences) - 1}}},
        "required": ["highlight_sentence_ids"], "additionalProperties": False}
    prompt = (
        "You are the Decision Explanation Agent of an industrial energy-optimisation tool. "
        "Select up to three of the following verified sentences to highlight for a plant manager. "
        'Return JSON only: {"highlight_sentence_ids": [0, 1]}. Use valid zero-based IDs, no prose. '
        "Select sentences about validity, energy/cost tradeoffs and constraints. "
        "The application will copy the sentences exactly and retain the complete briefing.\n"
        + json.dumps(dict(enumerate(sentences)), ensure_ascii=False)
    )
    for attempt in range(2):
        try:
            r = httpx.post(f"{settings.ollama_url}/api/generate",
                           json={"model": settings.ollama_model, "prompt": prompt, "stream": False, "think": False,
                                 "keep_alive": settings.ollama_keep_alive,
                                 "format": selection_schema,
                                 "options": {"temperature": 0, "num_predict": 160}},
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
    try:
        selection = json.loads(text)
        ids = selection.get("highlight_sentence_ids") if isinstance(selection, dict) else None
        if (isinstance(ids, list) and 1 <= len(ids) <= 3
                and all(type(i) is int and 0 <= i < len(sentences) for i in ids)
                and len(set(ids)) == len(ids) and set(selection) == {"highlight_sentence_ids"}):
            highlights = "\n".join("- " + sentences[i] for i in sorted(ids))
            return {"text": "Highlights (see qualifications in the full briefing):\n" + highlights
                    + "\n\nFull verified briefing:\n" + deterministic_text,
                    "source": "llm", "model": settings.ollama_model,
                    "detail": "Ollama selected exact verified sentences; complete briefing retained. No generated claims shown."}
    except (ValueError, TypeError):
        pass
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
