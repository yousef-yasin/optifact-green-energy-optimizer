# Compliance matrix (official 100-point rubric)

Status: **Met** = evidence exists and was checked on 15 December 2026. **Team** = depends on the team on the day. **Partly** = met, with a limit judges may notice.
"Rehearsal" = `frontend/tests/e2e/rehearsal.mjs` (25 checks, real browser, fresh clone). "E2E check" = `scripts/verify_e2e.py` (70–71 checks, own database).

## 1. Model functionality and stability (30)

| Item | Pts | Status | Evidence |
| --- | --- | --- | --- |
| README-based startup | 10 | Met | README "Start the demo on Windows"; `START_DEMO.bat`. Fresh `git clone` + `START_DEMO.bat -Check`: installed, built, 70 checks passed, server started. Not yet tried on a second computer |
| Stability with changed inputs | 6 | Met | E2E check part 5: changed workbook gives a different, valid plan (8,937.8 → 8,496.0 kWh). `2_changed_factory.xlsx` imported via the API. Judge test step 11 (demand ×1.30, deadlines −8 h) |
| Invalid / incomplete input | 4 | Met | `3_invalid_factory.xlsx` → HTTP 422 naming SO-101 and SO-103, nothing stored. Rehearsal: negative quantity refused on screen. Missing or unknown columns, oversize files: `tests/test_factory_data.py`. Impossible missions return `INFEASIBLE`/`NO_SOLUTION` (E2E check part 4) |

## 2. Agent depth (25)

| Item | Pts | Status | Evidence |
| --- | --- | --- | --- |
| Goal decomposition | 8 | Partly | A mission is split into eight agent tasks; Production Planning turns 14 orders into 28 operations with 62 machine options; Data Quality can stop the run. Limit: the order of agents is fixed, and the language model does not plan |
| Real actions, visible before/after | 6 | Met | Stored data sets, plans, approvals and dispatch lists; baseline vs optimized table and Gantt chart; every tool call with input and output under **Evidence**. The release is simulated (no machine is controlled) |
| At least two genuine external tools | 7 | Met | Our World in Data (Ember) carbon intensity and Open-Meteo weather, called in every mission. URL, HTTP 200 and SHA-256 shown in the UI (rehearsal section 3; `verify_e2e.py --external`). Limit: the carbon factor converts kWh into reported CO2e and the weather is advice for the reviewer; neither changes the schedule |
| Human approval | 4 | Met | Release refused before approval (HTTP 409) and no release button shown; named approval; release only once. Rehearsal section 4; `tests/test_release_safety.py` |

## 3. Quick judging session (25)

| Item | Pts | Status | Evidence |
| --- | --- | --- | --- |
| Successful run | 6 | Met / Team | Rehearsal and E2E check pass on a fresh clone. On the day: run `START_DEMO.bat -Check` 10 minutes early |
| Technical Q&A readiness | 6 | Team | `docs/JUDGE_QA.md`; each presenter must practise their answers |
| Clear explanation | 3 | Team | `docs/VIDEO_SCRIPT.md`, the technical description, the plain-language briefing of agent 7 |
| Team participation | 3 | Team | `docs/TEAM_ROLES.md` gives every member a speaking part |
| Handling a new live input | 7 | Met | **Factory data** page (edit or Excel import), stored as a new data set and used by the next run; rehearsal section 1; judge workbooks |

## 4. Code, documentation and data (10)

| Item | Pts | Status | Evidence |
| --- | --- | --- | --- |
| Code organization | 3 | Met | `backend/agents`, `backend/optimization`, `backend/core`, `backend/app`; `frontend/src`; generated API contracts in `contracts/`; 284 Python tests, 101 frontend unit tests, 2 browser suites |
| Technical description | 3 | Met | `artifacts/OPTIFACT_Technical_Description.pdf`, exactly 2 pages (checked by `tests/test_submission_files.py`) |
| Run instructions | 2 | Met | README; `docs/SUBMISSION_CHECKLIST.md` (exact commands) |
| Safe data sources | 2 | Met | `docs/DATA_SOURCES.md`: synthetic plant, no personal data, CC BY 4.0 services, only country code or coordinates sent |

## 5. Impact (10)

| Item | Pts | Status | Evidence |
| --- | --- | --- | --- |
| Measurable impact | 4 | Partly | Before/after on the same data, recomputed independently: e.g. −7.8% kWh, −13.2% cost, −36.6% peak-period energy, −23.9% waste (E2E check of 15 Dec). Limit: simulated on synthetic data, not measured in a factory |
| Target-user fit | 3 | Partly | Production planners in energy-intensive plants with time-of-use tariffs; JOD, Jordanian grid factor, Arabic interface, Excel input. Limit: not yet tested with a real planner |
| Post-competition potential | 3 | Partly | Runs on one office PC for about 7 JOD/month; next steps: pilot with real meter data, login, factory-system connector (technical description §8–9). Not started |

## Six mandatory deliverables

| # | Deliverable | Status | Where |
| --- | --- | --- | --- |
| 1 | Working application with local startup instructions | Met | `START_DEMO.bat`, README |
| 2 | Source code accessible to judges | Met, see note | Public repository; the work is on branch `fix/end-to-end-verification`. `main` does not contain it yet |
| 3 | README with setup, test inputs and ready initial state | Met | README sections "Start the demo on Windows" and "Initial state and test inputs" |
| 4 | Exactly 2-page technical description | Met | Architecture §1, tools and reasons §3, model and reason §2 and §4, human approval §5, capabilities and limits §7 and §9, monthly cost §8 |
| 5 | Data-source documentation, no real personal data | Met | `docs/DATA_SOURCES.md` |
| 6 | Video under 10 minutes | **Team (tonight)** | Script: `docs/VIDEO_SCRIPT.md` (9 minutes) |
