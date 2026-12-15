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

Judge scenarios: [JUDGE_QUICK_TEST.md](JUDGE_QUICK_TEST.md). Questions: [JUDGE_QA.md](JUDGE_QA.md). Rubric mapping: [COMPLIANCE_MATRIX.md](COMPLIANCE_MATRIX.md). Video: [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md). Roles: [TEAM_ROLES.md](TEAM_ROLES.md).

## Verified on 15 December 2026

- [x] Fresh `git clone` + `START_DEMO.bat -Check`: packages installed, UI built, 70 automatic checks passed, server started on a disposable database.
- [x] Browser rehearsal on that install: 25 checks passed (invalid input refused, new data saved and used, eight agents, both external tools HTTP 200 with SHA-256, approval gate, simulated release, PDF/XLSX/CSV, audit trail).
- [x] Real local model: `verify_e2e.py --external --require-llm` passed 71 checks; agent 7 recorded `source: llm, model: llama3.2:3b`.
- [x] Judge workbooks imported through the API: demo and changed accepted, invalid refused (SO-101, SO-103), nothing stored for it.
- [x] Technical description: exactly 2 pages, including monthly cost with assumptions.
- [x] Python tests 272 passed; frontend unit tests 101; browser suites 18 (API) and 22 (mock).
- [x] Deliverables 1–5 complete (see COMPLIANCE_MATRIX.md). Repository is public.

## Remaining team tasks

- [ ] Record the video (under 10 minutes) from VIDEO_SCRIPT.md.

## Before the judging session (not deliverables)

- [ ] Each presenter practises JUDGE_QA.md.
- [ ] Run `START_DEMO.bat -Check` 10 minutes before the session.
