# Compliance matrix

> **Incomplete: the official text is missing.** The official scoring criteria, their points (100 in total) and the exact list of the six mandatory deliverables are not in this repository. The tables below use the requirements from the team's work order. Do not submit this file before the column "Official reference" is filled in from the official document.

Status: **Done** = implemented and checked by the named evidence. **Team** = needs the team. **Optional** = works only under the stated condition.

## Requirements

| # | Requirement (work order) | Official reference / points | Status | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Runs reliably from the README | ? | Done | `START_DEMO.bat`, README. Not yet tried on a second computer |
| 2 | Eight agents, real tasks, correct order | ? | Done | `backend/agents/orchestrator.py`; `verify_e2e.py` part 1 |
| 3 | Real CP-SAT optimization, measurable before and after | ? | Done | `backend/optimization/`; energy and cost recomputed in `verify_e2e.py` |
| 4 | At least two real external tools | ? | Done | `backend/agents/external_tools.py`; `verify_e2e.py --external` |
| 5 | New factory data entered or imported and used | ? | Done | Factory data page; `tests/test_factory_data.py` |
| 6 | Changed and invalid inputs handled | ? | Done | `verify_e2e.py` parts 4 and 5 |
| 7 | Progress, outputs, reasoning and evidence visible | ? | Done | Evidence panels; `frontend/tests/e2e/rehearsal.mjs` |
| 8 | Stop for human approval before simulated execution | ? | Done | `approval_controller.py`; `tests/test_release_safety.py` |
| 9 | Audit history; PDF, XLSX, CSV | ? | Done | `backend/app/reports.py`; `verify_e2e.py` part 3 |
| 10 | README, two-page description, data sources, Windows setup | ? | Done | See the next table |
| – | Local language model | ? | Optional | Used only with Ollama, `llama3.2:3b` and 3 GB of free memory |

## Deliverables

The official six are not known. These are the items named in the work order.

| Deliverable | Official reference | Status | File |
| --- | --- | --- | --- |
| Working application and source code | ? | Done | Repository, `START_DEMO.bat` |
| Demo video, at most 10 minutes | ? | **Team: to be recorded** | Script: `docs/VIDEO_SCRIPT.md` |
| README with Windows setup | ? | Done | `README.md` |
| Technical description, two pages | ? | Done | `artifacts/OPTIFACT_Technical_Description.pdf` |
| Data-source documentation | ? | Done | `docs/DATA_SOURCES.md` |
| Demo data set | ? | Done | `datasets/demo_factory`, `datasets/judge_inputs` |

## Known gaps a judge may notice

- No login: reviewer names are typed, not verified.
- Savings are simulated on synthetic data; there is no real factory partner.
- A short solve usually ends `FEASIBLE`, not proven optimal. The gap is shown.
- The weather informs the reviewer but does not influence the schedule.
- The agent order is fixed. The language model does not plan or choose tools.
