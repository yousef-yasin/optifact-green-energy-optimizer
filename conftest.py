"""Applies to every test directory: bind the app to a throw-away database before anything imports it.

Without this, running backend/agents/tests on its own would point the application at backend/optifact.db.
"""
import os
import tempfile
from pathlib import Path

os.environ["OPTIFACT_DATABASE_URL"] = f"sqlite:///{(Path(tempfile.mkdtemp(prefix='optifact_test_')) / 'test.db').as_posix()}"
os.environ["OPTIFACT_LLM_MODE"] = "off"
os.environ["OPTIFACT_EXTERNAL_TOOLS"] = "off"  # tests never use the network
