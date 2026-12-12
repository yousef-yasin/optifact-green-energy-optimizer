"""The shipped .env.example must be safe to copy to .env as it is."""
from pathlib import Path

from sqlalchemy.engine import make_url

from app.config import ROOT, Settings


def test_env_example_keeps_the_default_absolute_database(monkeypatch):
    for key in ("OPTIFACT_DATABASE_URL", "OPTIFACT_LLM_MODE"):
        monkeypatch.delenv(key, raising=False)
    s = Settings(_env_file=ROOT / ".env.example")
    database = Path(make_url(s.database_url).database)
    assert database.is_absolute() and database == ROOT / "backend" / "optifact.db"
    assert s.llm_mode == "auto" and s.default_time_limit_s == 30
