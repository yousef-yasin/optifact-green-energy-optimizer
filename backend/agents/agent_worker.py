"""Run a pre-approval agent in an isolated process and return its state."""
from __future__ import annotations

import pickle
import sys

from .orchestrator import AGENT_REGISTRY


def main() -> None:
    name, mission_id, sequence, state = pickle.load(sys.stdin.buffer)
    agent = AGENT_REGISTRY.get(name)
    if agent is None or name == "Human Approval Controller":
        raise ValueError("Agent is not registered for isolated execution")
    outcome = agent(mission_id, sequence).execute(state)
    pickle.dump((outcome, state), sys.stdout.buffer, protocol=pickle.HIGHEST_PROTOCOL)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
