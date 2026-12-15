"""Runtime configuration (environment variables / .env)."""
from __future__ import annotations

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(ROOT / ".env"), env_prefix="OPTIFACT_", extra="ignore")

    database_url: str = f"sqlite:///{(ROOT / 'backend' / 'optifact.db').as_posix()}"
    demo_dataset_dir: str = str(ROOT / "datasets" / "demo_factory")
    artifacts_dir: str = str(ROOT / "artifacts")
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # LLM: "auto" tries Ollama and falls back to deterministic text; "off" never calls an LLM.
    llm_mode: str = "auto"
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "llama3.2:3b"
    # Loading a model into a full memory can stall the whole computer. Below this the LLM is skipped, and the plan says so.
    ollama_min_free_ram_gb: float = Field(default=3.0, ge=0)
    # The model is used once per mission; release its memory (several GB) at once so the next solver run has it.
    ollama_keep_alive: str = "0s"
    llm_timeout_s: float = 60.0
    mission_llm_timeout_s: float = Field(default=180.0, gt=0)
    # Public web services used by two agents (see agents/external_tools.py): "auto" calls them, "off" never does.
    external_tools: str = "auto"
    external_tool_timeout_s: float = Field(default=15.0, gt=0)
    agent_timeout_s: float = Field(default=300.0, gt=0)
    default_time_limit_s: float = 30.0
    solver_workers: int = 8


settings = Settings()
