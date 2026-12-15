# OPTIFACT — The Green Industrial Decision Engine

Eight orchestrated agents + Google OR-Tools CP-SAT + independent validation + mandatory human approval,
optimizing a factory schedule for kWh, electricity cost (JOD, time-of-use), peak energy and material waste.
**All bundled data is synthetic; all results are simulations, not measured savings.**

## Start the demo on Windows

1. Install [Python 3.10](https://www.python.org/downloads/release/python-31011/) (tick "Add python.exe to PATH") and [Node.js 22](https://nodejs.org/). You need about 1 GB of free disk and an internet connection for the first start.
2. Double-click **`START_DEMO.bat`**. The first start installs the packages and builds the interface (a few minutes).
3. The browser opens at **Factory data**. Edit an order or import a workbook, then run **Optimization**, review and approve in **Approvals**, and download the files in **Reports**.

Every start creates a new, disposable database in `.demo\`. `backend\optifact.db` is never opened. Options: `-Check` (run the automatic check first), `-KeepData` (continue the last demo), `-Offline`, `-NoLlm`, `-NoBrowser`, `-Port 8020`.

| Document | Content |
| --- | --- |
| [docs/JUDGE_QUICK_TEST.md](docs/JUDGE_QUICK_TEST.md) | 10-minute test with expected results |
| [docs/TECHNICAL_DESCRIPTION.md](docs/TECHNICAL_DESCRIPTION.md) | Two-page description ([PDF](artifacts/OPTIFACT_Technical_Description.pdf)) |
| [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) | What is real, what is synthetic, licences, workbook format |
| [docs/COMPLIANCE_MATRIX.md](docs/COMPLIANCE_MATRIX.md) | Requirements and evidence |
| [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md), [docs/TEAM_ROLES.md](docs/TEAM_ROLES.md) | Video and presentation |
| [docs/SUBMISSION_CHECKLIST.md](docs/SUBMISSION_CHECKLIST.md) | Exact commands, what was verified, what is still open |

**If something fails:** "Port is already in use" → add `-Port 8020`. "LLM skipped" → less than 3 GB of memory is free; close programs or continue without the model. A warning on agent 1 or 3 → a web service could not be reached; the mission continues without its data.

## Initial state and test inputs

**Ready initial state:** every `START_DEMO.bat` start creates a new database holding only the synthetic demo plant (6 machines, 8 products, 14 orders, 72 hours, illustrative tariff). There are no missions, plans or approvals yet, and earlier demos are not visible. `-KeepData` continues the last one instead.

| Test input | Where | Expected |
| --- | --- | --- |
| Demo plant | Loaded automatically; also `datasets/judge_inputs/1_demo_factory.xlsx` | Accepted |
| Changed plant (half of SO-101, earlier SO-102 deadline, higher peak tariff) | `datasets/judge_inputs/2_changed_factory.xlsx` | Accepted as a new data set; different result |
| Invalid plant (negative quantity, negative due hour) | `datasets/judge_inputs/3_invalid_factory.xlsx` | Refused; SO-101 and SO-103 named; nothing stored |
| Live input | **Factory data** page: change any order, then **Check and save as new data** | Used by the next run |
| Mission that cannot be met | **Optimization**: deadline shift -8 h, demand ×1.30 | `INFEASIBLE` or `NO_SOLUTION` with the reason; no plan offered |

Step-by-step test: [docs/JUDGE_QUICK_TEST.md](docs/JUDGE_QUICK_TEST.md). Source code: https://github.com/yousef-yasin/optifact-green-energy-optimizer (branch `fix/end-to-end-verification`).

## Manual setup

These commands use the default database `backend\optifact.db`. Set `OPTIFACT_DATABASE_URL` first if that file must not be touched.

Requirements: Python 3.10 (tested with 3.10.11), Node 22 or newer (tested with 22.19) and about 600 MB of disk. Run from the repository folder in PowerShell:

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
cd frontend; npm install; npm run build; cd ..
cd backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010
```

On Linux or macOS use `backend/.venv/bin/python` (not tested). The first start creates `backend/optifact.db` and loads the synthetic plant in `datasets/demo_factory` (`scripts\generate_demo_dataset.py` regenerates those files). To use another database, set `OPTIFACT_DATABASE_URL`, e.g. `sqlite:///D:/data/optifact.db`. The database needs no server and no migration step; there is no upgrade path between schema versions yet.

**Check that everything works** (about 3 minutes, on its own throw-away database):

```powershell
backend\.venv\Scripts\python.exe scripts\verify_e2e.py
```

It runs a real mission through all eight agents and CP-SAT, recomputes the key figures independently, and tests the approval gate, a single simulated release, the audit trail, the exports and an infeasible mission. It also imports a changed and an invalid workbook. Add `--external` to require real answers from both web services, and `--require-llm` to require a real model call.

**Rehearse the demo in a real browser** (needs Chrome or Edge, and a server started with `START_DEMO.bat`): `node frontend\tests\e2e\rehearsal.mjs http://127.0.0.1:8010`. It enters data, runs the agents, approves, releases, and saves screenshots and reports.

Open http://127.0.0.1:8010 (backend serves the built UI). Dev UI: `cd frontend; npm run dev:api` → http://localhost:5173.

**Data source.** The build command decides where the UI gets its data; API errors are shown, never replaced by mock data.

| Command (in `frontend/`) | Data | Output |
| --- | --- | --- |
| `npm run build` | Real backend API | `dist/`, served by the backend |
| `npm run build:mock` | Synthetic in-browser demo | `dist-mock/`, for the browser tests |
| `npm run dev:api` | Real backend API | dev server |
| `npm run dev` | Synthetic in-browser demo, unless `VITE_DATA_SOURCE=api` is set | dev server |


- Full scripted demo (needs running API): `backend\.venv\Scripts\python.exe scripts\run_demo.py`
- Tests (install dev deps once: `backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt`):
  `backend\.venv\Scripts\python.exe -m pytest` (from repo root; includes the agent tests, uses a temporary database and runs real CP-SAT solves, so it takes several minutes)
- Frontend tests: `cd frontend; npm run typecheck; npm test`; browser tests (need Chrome or Edge): `npm run build:mock; npm run test:e2e` and `npm run build; npm run test:e2e:api`
- Rebuild the technical PDF and the judge workbooks: `backend\.venv\Scripts\python.exe scripts\build_submission_files.py`
- Settings: copy `.env.example` to `.env` only if you need to change a default.
- API docs: http://127.0.0.1:8010/docs
- API contract (OpenAPI + JSON Schemas, generated from `backend/app/schemas.py`): see [`contracts/README.md`](contracts/README.md).
  Regenerate with `backend\.venv\Scripts\python.exe scripts\export_contracts.py`, verify with `--check`.

Port 8010 is used because 8000 is commonly taken.

## How the eight agents work

`POST /api/missions` starts one background run. `backend/agents/orchestrator.py` calls the agents in this order, each in its own process (the last one in the API process, because it writes the plans). Every run and tool call is stored in `agent_runs` and `tool_calls` and returned by `GET /api/missions/{id}/trace`. If an agent fails, the mission ends `FAILED` with the reason; nothing is filled in.

| # | Agent | Input → output | Method | If it finds a problem |
| --- | --- | --- | --- | --- |
| 1 | Factory Intelligence | plant data → capacity, machine load, bottleneck (quoted in the explanation) | Calculation | Warning when a group is over 100% |
| 2 | Data Quality | plant data → schema, reference, tariff, window and material checks, score | Rules | A critical issue ends the mission `BLOCKED` before the solver |
| 3 | Energy Intelligence | tariff, routings → price profile, machine ranking, minimum energy (quoted in the explanation) | Calculation | – |
| 4 | Production Planning | orders, scenario → 2 operations per order with machines, durations and windows. **This is the problem the solver gets** | Calculation | – |
| 5 | Optimization | that problem, weights → earliest-due-date baseline and optimized plan | **OR-Tools CP-SAT** | `INFEASIBLE` with the conflicting constraints, or `NO_SOLUTION`; no plan is offered |
| 6 | Independent Validation | both plans → 12 checks recomputed from the plant data | Rules | Mission `BLOCKED`, plan cannot be approved |
| 7 | Decision Explanation | results of 1–6 → comparison and written briefing | Calculation, **plus an optional local LLM** | Falls back to the calculated text and says why |
| 8 | Human Approval | validated plan → saved plan waiting for a person | Rules; the decision is always a person's | No approvable plan, no release |

**External tools.** Two agents call public web services in every mission; no key is needed. The request address, HTTP status, time and SHA-256 of each answer are stored and shown under **Evidence**.

| Tool | Agent | Service | Effect |
| --- | --- | --- | --- |
| `fetch_grid_carbon_intensity` | 3 Energy Intelligence | Our World in Data (Ember) | CO2e of baseline and plan |
| `fetch_site_weather` | 1 Factory Intelligence | Open-Meteo | Temperature and sunshine for the reviewer; not used by the solver |

If a service fails, the call is stored as an error, the agent shows a warning, and no value is made up. `OPTIFACT_EXTERNAL_TOOLS=off` disables both.

**Where a language model is used.** Only in two places, both through a local [Ollama](https://ollama.com) server, and never for numbers, optimization, validation or approval:

- Agent 7 asks the model which verified sentences matter most. The model returns sentence numbers; the app copies the sentences and always keeps the full briefing.
- `POST /api/missions/interpret` with `"use_llm": true` suggests requirements found in free text. Only exact quotes from the request are accepted, and a person must confirm them. The web UI does not use this endpoint yet.

The default model is `llama3.2:3b`. OPTIFACT never downloads a model: install it yourself with `ollama pull llama3.2:3b`, or set `OPTIFACT_OLLAMA_MODEL` to one you have. The model is skipped when less than 3 GB of memory is free (`OPTIFACT_OLLAMA_MIN_FREE_RAM_GB`). `GET /api/health` shows whether the model is ready, and each explanation ends with its source. Without a model everything else works unchanged. No API key is needed, and the model runs on this computer.

## Limits to know before real use

- **There is no login.** Anyone who can reach the port can approve and release plans, and reviewer names are typed, not verified. Keep it on `127.0.0.1`.
- The release is simulated: it stores a dispatch list, but no machine or MES is connected.
- Machines, products, routings and materials can be changed only through the Excel workbook, not on screen.
- Run one backend process. The "one mission at a time" rule is held in that process.
- A 30 s solve usually ends `FEASIBLE`, not proven optimal. The gap to the proven bound is shown.
- PDF reports cannot print Arabic letters (names entered in Arabic appear as boxes).

In **Optimization → Saved optimization result**, open a saved plan-detail API JSON response or an agent trace export containing a `plan`. This viewer reads the selected file in the browser without sending it to the API. Include `baseline.kpis` to see increases in peak hourly demand and makespan. Peak hourly demand comes from the one-hour electricity profile. It is distinct from the maximum demand reported at the solver's finer time resolution.

The viewer provides Arabic labels for validation checks C10–C12. The frontend has no verified localization mechanism for backend explanations, so it labels and displays the original explanation verbatim. The demo scheduler has no solver objective bound or branch count. Its synthetic candidate total is not used as a substitute.

Run the focused result rendering tests without a server or temporary bundle from the repository root:

```powershell
node frontend/node_modules/typescript/bin/tsc --project frontend/tsconfig.json --noEmit --incremental false
node --test --test-reporter=spec frontend/tests/unit/result-presentation.test.mjs
```
