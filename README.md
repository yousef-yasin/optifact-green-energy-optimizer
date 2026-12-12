# OPTIFACT — The Green Industrial Decision Engine

Eight orchestrated agents + Google OR-Tools CP-SAT + independent validation + mandatory human approval,
optimizing a factory schedule for kWh, electricity cost (JOD, time-of-use), peak energy and material waste.
**All bundled data is synthetic; all results are simulations, not measured savings.**

## Windows quick start
```powershell
cd E:\OPTIFACT
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
backend\.venv\Scripts\python.exe scripts\generate_demo_dataset.py
cd frontend; npm install; npm run build; cd ..
cd backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010
```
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
  `backend\.venv\Scripts\python.exe -m pytest` (from repo root; uses a temporary database and runs real CP-SAT solves, so it takes several minutes)
- Frontend tests: `cd frontend; npm run typecheck; npm test`
- Settings: copy `.env.example` to `.env` only if you need to change a default.
- API docs: http://127.0.0.1:8010/docs
- API contract (OpenAPI + JSON Schemas, generated from `backend/app/schemas.py`): see [`contracts/README.md`](contracts/README.md).
  Regenerate with `backend\.venv\Scripts\python.exe scripts\export_contracts.py`, verify with `--check`.

Port 8010 is used because 8000 is commonly taken. Optional LLM: `ollama pull qwen3:4b`; without it a deterministic explanation is used.

In **Optimization → Saved optimization result**, open a saved plan-detail API JSON response or an agent trace export containing a `plan`. This viewer reads the selected file in the browser without sending it to the API. Include `baseline.kpis` to see increases in peak hourly demand and makespan. Peak hourly demand comes from the one-hour electricity profile. It is distinct from the maximum demand reported at the solver's finer time resolution.

The viewer provides Arabic labels for validation checks C10–C12. The frontend has no verified localization mechanism for backend explanations, so it labels and displays the original explanation verbatim. The demo scheduler has no solver objective bound or branch count. Its synthetic candidate total is not used as a substitute.

Run the focused result rendering tests without a server or temporary bundle from the repository root:

```powershell
node frontend/node_modules/typescript/bin/tsc --project frontend/tsconfig.json --noEmit --incremental false
node --test --test-reporter=spec frontend/tests/unit/result-presentation.test.mjs
```
