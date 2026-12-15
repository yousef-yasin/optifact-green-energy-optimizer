<div align="center">

# OPTIFACT

### Green production planning with eight agents and human approval

Plan a factory's production so it uses **less electricity**, **costs less** and **wastes less material**,<br/>
check every number independently, and release nothing until a named person approves.

[![RoboCraft 2.0.0 · Track 2](https://img.shields.io/badge/RoboCraft_2.0.0-Green_Economy_%26_Energy-a3e635?style=flat-square&labelColor=0d1117)](artifacts/OPTIFACT_Technical_Description.pdf)
[![License: MIT](https://img.shields.io/badge/license-MIT-a3e635?style=flat-square&labelColor=0d1117)](LICENSE)
[![Platform: Windows 10/11](https://img.shields.io/badge/platform-Windows_10%20%7C%2011-a3e635?style=flat-square&labelColor=0d1117)](#quick-start-on-windows)
<br/>
[![Python 3.10](https://img.shields.io/badge/Python-3.10-3776ab?style=flat-square&logo=python&logoColor=white&labelColor=0d1117)](https://www.python.org/downloads/release/python-31011/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?style=flat-square&logo=fastapi&logoColor=white&labelColor=0d1117)](backend/requirements.txt)
[![OR-Tools CP-SAT](https://img.shields.io/badge/OR--Tools_CP--SAT-9.15-4285f4?style=flat-square&logo=google&logoColor=white&labelColor=0d1117)](backend/optimization/cpsat_solver.py)
[![React + TypeScript](https://img.shields.io/badge/React_%2B_TypeScript-UI-61dafb?style=flat-square&logo=react&logoColor=white&labelColor=0d1117)](frontend/package.json)
[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-5fa04e?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=0d1117)](https://nodejs.org/)

**[▶ Demo video](https://youtu.be/oP9858zdE3M)** &nbsp;·&nbsp;
**[📄 Technical description (PDF)](artifacts/OPTIFACT_Technical_Description.pdf)** &nbsp;·&nbsp;
**[⏱ 10-minute judge test](docs/JUDGE_QUICK_TEST.md)** &nbsp;·&nbsp;
**[❓ Technical Q&A](docs/JUDGE_QA.md)** &nbsp;·&nbsp;
**[✅ Compliance matrix](docs/COMPLIANCE_MATRIX.md)**

</div>

> [!IMPORTANT]
> **Synthetic data, simulated release.** The bundled plant, customers and tariff are invented. All savings are simulations against a baseline plan, not measured results. "Release" stores a dispatch list only. OPTIFACT does not connect to or control any machine.

<p align="center">
  <img src="docs/images/agents-running.png" alt="Eight agents running, with live evidence from the external tools" width="900"/>
  <br/><sub>The Optimization screen: eight agents running, with live evidence from the external tools.</sub>
</p>

## At a glance

| | |
| --- | --- |
| **Problem** | Electricity costs more at some hours than others, and the same product needs different energy on different machines. Planners usually schedule by due date and ignore both. |
| **Solution** | A fixed pipeline of eight agents reads and checks the factory data, calls two public data services, builds the scheduling problem and solves it with Google OR-Tools CP-SAT. It then validates the result independently, explains the trade-offs and stops until a named person approves the plan. |
| **Agents** | 8, in a fixed order; agents 1–7 each run in their own process with a timeout. CP-SAT is a tool used by agent 5, not an agent. |
| **External data** | [Open-Meteo](https://open-meteo.com) weather (advisory only) and the [Our World in Data](https://ourworldindata.org/grapher/carbon-intensity-electricity) grid carbon factor (CO2e reporting). Both are free and keyless. |
| **Human control** | Release before approval is refused by the backend (HTTP 409); a plan is released once, and only in simulation. |
| **Language model** | Optional, local (`llama3.2:3b` via Ollama). It only highlights already-verified sentences and never makes planning decisions. |
| **Evidence** | Every agent run and tool call is stored and shown; the audit trail and PDF, Excel and CSV reports can be downloaded. |

## Contents

- [Why OPTIFACT](#why-optifact)
- [Quick start on Windows](#quick-start-on-windows)
- [How it works](#how-it-works)
- [Demo data and test scenarios](#demo-data-and-test-scenarios)
- [Tests](#tests)
- [Manual setup and development](#manual-setup-and-development)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Limitations and roadmap](#limitations-and-roadmap)
- [Contributing](#contributing)
- [License](#license)

## Why OPTIFACT

**Problem.** Electricity often costs more at some hours than at others, and the same product needs different amounts of energy on different machines. Planners usually schedule by due date and ignore both.

**Solution.** OPTIFACT finds a schedule that meets every deadline and shop-floor rule while lowering electricity cost, energy use, peak-hour energy and material waste. Every number is checked by an independent validator, and no plan is released without a person's approval.

**Example (synthetic plant, 15 December 2026, 20-second solve):**

| Measure | Earliest-due-date baseline | OPTIFACT plan | Change |
| --- | ---: | ---: | ---: |
| Electricity | 9,689 kWh | 8,938 kWh | **−7.8%** |
| Electricity cost | 927 JOD | 804 JOD | **−13.2%** |
| Energy in peak hours | 1,695 kWh | 1,074 kWh | **−36.6%** |
| Material waste | 219 kg | 166 kg | **−23.9%** |
| Time to finish all orders | 61 h | 70 h | **+14.8% (worse)** |

> [!NOTE]
> The solver stopped at its time limit with status `FEASIBLE` (valid, not proven optimal). Results vary between runs. Trade-offs that get worse are always shown.

## Quick start on Windows

> **You need:** Windows 10 or 11 · [Python 3.10](https://www.python.org/downloads/release/python-31011/) (tick "Add python.exe to PATH") · [Node.js 22 or newer](https://nodejs.org/) · [Git](https://git-scm.com/) · about 1 GB of free disk · internet access for the first start and the external tools.
> No account, login or API key is needed.

**1. Clone and start** (PowerShell):

```powershell
git clone https://github.com/yousef-yasin/optifact-green-energy-optimizer.git
cd optifact-green-energy-optimizer
.\START_DEMO.bat
```

The first start creates `backend\.venv`, installs the Python and Node packages and builds the interface, which takes a few minutes. The browser then opens http://127.0.0.1:8010 at **Factory data**.

**2. Walk through the demo:**

| Step | Page | What to do |
| :---: | --- | --- |
| 1 | **Factory data** | Change an order or import a workbook, then select **Check and save as new data**. |
| 2 | **Optimization** | Select **Run optimization** and watch the eight agents. Open **Evidence** to see every tool call. |
| 3 | **Approvals** | Read the comparison and trade-offs, enter your name and approve, then **Release to shop floor** (simulated). |
| 4 | **Reports** | Download PDF, Excel and CSV, and open **Audit trail**. |

Each start uses a new, disposable database in `.demo\` that holds only the demo plant; earlier runs are not visible.

**3. Launcher options:**

| Option | Effect |
| --- | --- |
| `START_DEMO.bat -Check` | Runs the automatic end-to-end check (about 3 minutes) before starting |
| `START_DEMO.bat -Port 8020` | Uses another port |
| `START_DEMO.bat -KeepData` | Continues with the database of the last start |
| `START_DEMO.bat -Offline` | Does not call the external services |
| `START_DEMO.bat -NoLlm` | Does not use the local language model |
| `START_DEMO.bat -NoBrowser` | Does not open the browser |

> [!TIP]
> **Optional local language model:** install [Ollama](https://ollama.com) and run `ollama pull llama3.2:3b` yourself. OPTIFACT never downloads a model. Everything works without it.

## How it works

```mermaid
flowchart LR
    U([Planner]) -->|edits or imports data| FD[Factory data<br/>new data set]
    FD --> A1
    subgraph Pipeline["Agent pipeline (fixed order)"]
        A1[1 Factory Intelligence] --> A2[2 Data Quality] --> A3[3 Energy Intelligence] --> A4[4 Production Planning]
        A4 --> A5[5 Optimization<br/>OR-Tools CP-SAT] --> A6[6 Independent Validation] --> A7[7 Decision Explanation] --> A8[8 Human Approval]
    end
    A1 -.->|weather| OM[(Open-Meteo)]
    A3 -.->|grid CO2e factor| OW[(Our World in Data / Ember)]
    A7 -.->|optional| LL[(Local Ollama<br/>llama3.2:3b)]
    A8 --> R{Person approves?}
    R -->|yes| X[Simulated release<br/>dispatch list]
    R -->|no / modify| A6
    X --> REP[PDF / XLSX / CSV reports]
    Pipeline --> DB[(SQLite: runs, tool calls,<br/>plans, audit log)]

    classDef agent fill:#1a2310,stroke:#a3e635,color:#ecfccb
    classDef human fill:#3b2f0b,stroke:#f59e0b,color:#fef3c7
    classDef ext fill:#0f1a24,stroke:#38bdf8,color:#e0f2fe
    classDef store fill:#161b22,stroke:#8b949e,color:#e6edf3
    class A1,A2,A3,A4,A5,A6,A7 agent
    class A8,R,U human
    class OM,OW,LL ext
    class DB,REP,X,FD store
    style Pipeline fill:#0d1117,stroke:#a3e635,color:#a3e635
```

<sub>Green: automated agents · amber: human decision · blue: external or optional services (dashed = tool call) · grey: data and outputs.</sub>

The backend (Python, FastAPI) runs the agents in this order. Agents 1–7 each run in their own process with a timeout. Every run and tool call is stored with its input, output, duration and error and shown in the interface.

| # | Agent | What it does | If something is wrong |
| :---: | --- | --- | --- |
| 1 | Factory Intelligence | Builds the plant model, capacity and bottleneck; fetches site weather | Warns about overloaded machine groups |
| 2 | Data Quality | Checks schema, references, tariff, time windows and materials | A critical issue stops the mission (`BLOCKED`) |
| 3 | Energy Intelligence | Analyses the tariff and machine efficiency; fetches the grid carbon factor | Continues without CO2e if the service fails |
| 4 | Production Planning | Turns orders into operations with machine options and windows | – |
| 5 | Optimization | Computes the baseline and the optimized plan with CP-SAT | Reports `INFEASIBLE` or `NO_SOLUTION`; no plan is offered |
| 6 | Independent Validation | Recomputes 12 checks without using the solver model | The plan cannot be approved |
| 7 | Decision Explanation | Compares the plans, lists trade-offs, writes the briefing | Uses the calculated text if the model is unavailable |
| 8 | Human Approval | Saves the plan and locks release until a person decides | – |

### Optimization

Each order has a forming and a finishing operation on a 15-minute grid. CP-SAT chooses a machine and start time for each operation under these rules: deadlines, no overlaps, forming before finishing, sequence-dependent changeovers, maintenance and unstaffed hours, and material stock with deliveries. The objective is a weighted sum of electricity cost (time-of-use tariff), total kWh, peak-hour kWh and material waste. The baseline is earliest-due-date dispatching under the same rules.

### External tools

Both are public, free and keyless. Only a country code, or coordinates and dates, are sent.

| Tool | Agent | Service | Used for |
| --- | :---: | --- | --- |
| `fetch_grid_carbon_intensity` | 3 | [Our World in Data](https://ourworldindata.org/grapher/carbon-intensity-electricity) (Ember data) | CO2e of the baseline and the plan |
| `fetch_site_weather` | 1 | [Open-Meteo](https://open-meteo.com) forecast or archive | Temperature and sunshine for the reviewer; not an optimizer input |

The request address, HTTP status, size, time and SHA-256 of every answer are stored and shown under **Evidence**. If a service fails, the error is recorded and no value is made up.

### Role of the language model

The optional local model (`llama3.2:3b` via Ollama) only chooses which already-verified sentences of the briefing to highlight. The app copies those sentences exactly and keeps the full text. The model never produces numbers, schedules, validation results or approvals. It is skipped when less than 3 GB of memory is free, and the plan states its source (`llm` or `deterministic`). A real model answer was verified on 15 December 2026.

### Human approval

A named reviewer approves, rejects or modifies a plan; a modified plan is validated again. Release before approval is refused by the backend (HTTP 409), and a plan can be released only once. Imports, missions, decisions, refused releases, releases and report downloads are written to the audit log.

<table>
  <tr>
    <td width="50%"><img src="docs/images/approval.png" alt="Approval screen with baseline comparison and trade-offs"/></td>
    <td width="50%"><img src="docs/images/audit-trail.png" alt="Audit trail"/></td>
  </tr>
  <tr>
    <td align="center"><sub>Approval screen with baseline comparison and trade-offs</sub></td>
    <td align="center"><sub>Audit trail</sub></td>
  </tr>
</table>

## Demo data and test scenarios

| Input | Where | Expected result |
| --- | --- | --- |
| Demo plant: 6 machines, 8 products, 14 orders, 72 h | `datasets/demo_factory/` (loaded automatically) and `datasets/judge_inputs/1_demo_factory.xlsx` | ✅ Accepted |
| Changed plant | `datasets/judge_inputs/2_changed_factory.xlsx` | ✅ Accepted as a new data set; different result |
| Invalid plant | `datasets/judge_inputs/3_invalid_factory.xlsx` | ⛔ Refused; SO-101 and SO-103 named; nothing stored |
| Live edit | **Factory data** page | ✅ Used by the next run |
| Impossible mission | **Optimization**: deadline shift −8 h, demand ×1.30 | ⛔ `INFEASIBLE` or `NO_SOLUTION` with the reason |

A 10-minute test with expected results is in [docs/JUDGE_QUICK_TEST.md](docs/JUDGE_QUICK_TEST.md). The workbook format is described in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).

## Tests

Results on 15 December 2026 (Windows 11, Python 3.10.11, Node 22):

| Check | Command | Result |
| --- | --- | --- |
| Python unit, API, contract and agent tests | `backend\.venv\Scripts\python.exe -m pytest -q` | 284 passed |
| Frontend type check and unit tests | `cd frontend; npm run typecheck; npm test` | 101 passed |
| Browser tests, API mode | `cd frontend; npm run build; npm run test:e2e:api` | 18 passed |
| Browser tests, in-browser demo data | `cd frontend; npm run build:mock; npm run test:e2e` | 22 passed |
| API contracts match the code | `backend\.venv\Scripts\python.exe scripts\export_contracts.py --check` | Up to date |
| End-to-end check on its own database, from a fresh clone | `START_DEMO.bat -Check` | 70 checks passed |
| Same, requiring both web services and a real model answer | `backend\.venv\Scripts\python.exe scripts\verify_e2e.py --external --require-llm` | 71 checks passed |
| Full demo in a real browser | `node frontend\tests\e2e\rehearsal.mjs http://127.0.0.1:8010` (with the demo running) | 25 checks passed |

The end-to-end check runs a real mission through all eight agents and CP-SAT. It recomputes energy, cost and deadlines independently, tests the approval gate, the single simulated release, the audit trail and the exports, an infeasible mission, and a changed and an invalid workbook. The Python tests use temporary databases and real CP-SAT solves, so they take several minutes. The browser tests need Chrome or Edge.

## Manual setup and development

<details>
<summary><b>Manual setup without the launcher</b> (PowerShell, from the repository folder)</summary>

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
cd frontend; npm ci; npm run build; cd ..
New-Item -ItemType Directory -Force .demo | Out-Null
$env:OPTIFACT_DATABASE_URL = "sqlite:///$((Get-Location).Path -replace '\\','/')/.demo/dev.db"
cd backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010
```

Without `OPTIFACT_DATABASE_URL` the backend creates and uses `backend\optifact.db`. The backend serves the built interface at http://127.0.0.1:8010 and the API documentation at http://127.0.0.1:8010/docs. For a development UI with hot reload run `cd frontend; npm run dev:api` (http://localhost:5173). `npm run dev` uses in-browser demo data instead of the API.

</details>

<details>
<summary><b>Other scripts</b></summary>

| Command | Purpose |
| --- | --- |
| `backend\.venv\Scripts\python.exe scripts\export_contracts.py` | Regenerate the OpenAPI and JSON Schema contracts in `contracts/` from `backend/app/schemas.py` |
| `backend\.venv\Scripts\python.exe scripts\build_submission_files.py` | Rebuild the 2-page technical PDF and the judge workbooks |
| `backend\.venv\Scripts\python.exe scripts\generate_demo_dataset.py` | Regenerate the synthetic plant in `datasets/demo_factory` |
| `backend\.venv\Scripts\python.exe scripts\run_demo.py` | Scripted demo against a running API on port 8010 |

</details>

On Linux or macOS use `backend/.venv/bin/python`; this is not tested.

## Configuration

All settings have defaults. Copy `.env.example` to `.env` only to change one.

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPTIFACT_DATABASE_URL` | `backend\optifact.db` in the repository | Database (the launcher sets a disposable one) |
| `OPTIFACT_EXTERNAL_TOOLS` | `auto` | `off` disables both web services |
| `OPTIFACT_LLM_MODE` | `auto` | `off` disables the language model |
| `OPTIFACT_OLLAMA_MODEL` | `llama3.2:3b` | Local model to use |
| `OPTIFACT_OLLAMA_MIN_FREE_RAM_GB` | `3` | Skip the model below this much free memory |

See [`.env.example`](.env.example) for the full list.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Python 3.10 is needed" | Install Python 3.10 and tick "Add python.exe to PATH", then start again |
| "Node.js 22 or newer is needed" | Install Node.js, then start again |
| "Port is already in use" | `START_DEMO.bat -Port 8020` |
| Package installation fails | Check the internet connection and free disk, then start again; finished steps are skipped |
| Plan says "LLM skipped" | Less than 3 GB of memory is free, or Ollama is not running. Close programs or continue without the model |
| Warning on agent 1 or 3 | A web service could not be reached; the mission continues without its data. Use `-Offline` to skip them |
| Solver ends `FEASIBLE`, not `OPTIMAL` | Normal for a time-limited solve; the gap to the proven bound is shown. Raise the time limit to narrow it |

## Project structure

```text
backend/
  agents/            the eight agents, orchestrator, external tools, LLM guard (tests in agents/tests/)
  app/               FastAPI app, API schemas, reports, configuration
  core/              domain model, data loading, Excel workbook import/export
  optimization/      problem builder, CP-SAT model, baseline, evaluator, validator
frontend/
  src/               React + TypeScript interface (English and Arabic)
  tests/unit/        unit tests        tests/e2e/   browser tests and the demo rehearsal
contracts/           generated OpenAPI and JSON Schemas (do not edit by hand)
datasets/
  demo_factory/      synthetic demo plant (CSV + factory.json)
  judge_inputs/      demo, changed and invalid workbooks
docs/                technical description, data sources, judge test, Q&A, video script, roles, compliance matrix
docs/images/         screenshots from the 15 December 2026 rehearsal
artifacts/           technical description PDF and earlier recorded demo evidence (11 December 2026)
scripts/             launcher, end-to-end check, contract export, dataset and PDF generators
tests/               Python API, contract, optimization, safety and data tests
START_DEMO.bat       Windows launcher
```

## Documentation

| Document | Content |
| --- | --- |
| [Technical description (PDF, 2 pages)](artifacts/OPTIFACT_Technical_Description.pdf) | Architecture, tools, model, approval, limits, monthly cost ([Markdown source](docs/TECHNICAL_DESCRIPTION.md)) |
| [Data sources](docs/DATA_SOURCES.md) | What is real and what is synthetic, licences, workbook format |
| [Judge quick test](docs/JUDGE_QUICK_TEST.md) | 10-minute test with expected results |
| [Technical Q&A](docs/JUDGE_QA.md) | Short answers to likely questions |
| [Compliance matrix](docs/COMPLIANCE_MATRIX.md) | Competition rubric and deliverables mapped to evidence |
| [Submission checklist](docs/SUBMISSION_CHECKLIST.md) | Exact commands and what was verified |
| [Video script](docs/VIDEO_SCRIPT.md), [team roles](docs/TEAM_ROLES.md) | Presentation |
| [API contracts](contracts/README.md) | OpenAPI and JSON Schemas |
| [Agents](backend/agents/README.md) | Agent implementation notes |

## Limitations and roadmap

<table>
<tr><th width="55%">Current limits</th><th>Roadmap</th></tr>
<tr><td valign="top">

- No login: anyone who can reach the port can approve and release, and reviewer names are not verified. Keep it on `127.0.0.1`.
- Release is simulated; no machine, MES or ERP is connected.
- The bundled plant and tariff are synthetic; savings are not measured.
- Tested with 6 machines, 14 orders and 72 hours; larger plants are not tested.
- One mission at a time, in one backend process.
- The grid carbon factor is a yearly national average, so moving work between hours does not change CO2e.
- Machines, products and routings can be changed only through the Excel workbook, not on screen.
- PDF reports cannot print Arabic letters.
- Tested on Windows only.

</td><td valign="top">

1. Pilot with real meter and order data from one plant.
2. User login and verified reviewer identities.
3. Connector to the plant's planning or MES system.
4. Hourly grid carbon data, so CO2e can be optimized.

</td></tr>
</table>

## Contributing

1. Create a branch from `main`.
2. Make the change and add tests.
3. Run the Python tests, the frontend type check and unit tests, and `scripts\export_contracts.py --check`. If you changed `backend/app/schemas.py`, regenerate the contracts.
4. Open a pull request describing what changed and how it was tested.

Do not commit databases, `.env` files or real company or personal data; `.gitignore` excludes the common cases.

**Authors:** the OPTIFACT Team.

## License

OPTIFACT is released under the [MIT License](LICENSE), copyright 2026 OPTIFACT contributors. The license covers this repository's own code, documentation and synthetic data. Third-party packages installed from `backend/requirements.txt` and `frontend/package.json`, the optional Llama 3.2 model, and the data returned by Our World in Data and Open-Meteo keep their own licenses (see [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md)).
