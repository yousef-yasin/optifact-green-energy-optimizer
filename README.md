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
Open http://127.0.0.1:8010 (backend serves the built UI). Dev UI: `cd frontend; npm run dev` → http://localhost:5173.

- Full scripted demo (needs running API): `backend\.venv\Scripts\python.exe scripts\run_demo.py`
- Tests (install dev deps once: `backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt`):
  `backend\.venv\Scripts\python.exe -m pytest` (from repo root)
- API docs: http://127.0.0.1:8010/docs
- API contract (OpenAPI + JSON Schemas, generated from `backend/app/schemas.py`): see [`contracts/README.md`](contracts/README.md).
  Regenerate with `backend\.venv\Scripts\python.exe scripts\export_contracts.py`, verify with `--check`.

Port 8010 is used because 8000 is commonly taken. Optional LLM: `ollama pull qwen3:4b`; without it a deterministic explanation is used.
