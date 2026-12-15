# Submission checklist

## Exact commands (Windows, from the project folder)

| Purpose | Command |
| --- | --- |
| Start the demo (new disposable database, opens the browser) | `START_DEMO.bat` |
| Automatic check first, then start (about 3 min) | `START_DEMO.bat -Check` |
| Another port | `START_DEMO.bat -Port 8020` |
| Without internet / without the local model | `START_DEMO.bat -Offline` / `START_DEMO.bat -NoLlm` |
| Browser rehearsal against a running demo (Chrome or Edge) | `node frontend\tests\e2e\rehearsal.mjs http://127.0.0.1:8010` |
| Require a real local-model call (needs 3 GB free memory) | `backend\.venv\Scripts\python.exe scripts\verify_e2e.py --external --require-llm` |
| Rebuild the technical PDF and judge workbooks | `backend\.venv\Scripts\python.exe scripts\build_submission_files.py` |
| All Python tests | `backend\.venv\Scripts\python.exe -m pytest -q` |

Judge scenarios: [JUDGE_QUICK_TEST.md](JUDGE_QUICK_TEST.md). Video: [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md). Roles: [TEAM_ROLES.md](TEAM_ROLES.md).

## Verified on 15 December 2026

- Fresh `git clone` + `START_DEMO.bat -Check`: packages installed, UI built, 70 automatic checks passed, server started on a disposable database.
- Browser rehearsal on that install: 25 checks passed (invalid input refused, new data saved and used, eight agents, both external tools HTTP 200, approval gate, simulated release, PDF/XLSX/CSV, audit trail).
- Python tests 272 passed; frontend unit tests 101; browser suites 18 (API) and 22 (mock).

## Still open

- [ ] Official rubric (100 points) and the six mandatory deliverables: fill in docs/COMPLIANCE_MATRIX.md.
- [ ] Record the demo video (at most 10 minutes) from VIDEO_SCRIPT.md.
- [ ] Real local-model call: not yet shown, because free memory stayed below 3 GB. Close other programs, then run the `--require-llm` command above.
- [ ] Fill in names in TEAM_ROLES.md.
- [ ] Try `START_DEMO.bat` once on a teammate's computer.
