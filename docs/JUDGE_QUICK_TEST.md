# Quick test for judges (about 10 minutes)

Start with `START_DEMO.bat` (Windows). The first start installs packages and takes a few minutes. Each start uses a new, disposable database.

| # | Do this | Expected result |
| --- | --- | --- |
| 1 | **Factory data → Import Excel** → `datasets/judge_inputs/3_invalid_factory.xlsx` | Refused. SO-101 (quantity) and SO-103 (due hour) are named. Nothing is stored |
| 2 | Import `2_changed_factory.xlsx` | Stored as a new data set, and the header shows its name |
| 3 | Or change any order on that page and choose **Check and save as new data** | Same: a new data set; the original stays |
| 4 | **Optimization → Run optimization** | Agents go from waiting to running to finished, in order (about 35 s) |
| 5 | Open **Evidence** under Factory Intelligence and Energy Intelligence | Two tool calls marked **External tool**, with request address, HTTP 200 and SHA-256 |
| 6 | Copy a `request_url` into a browser | The public service returns the same kind of data |
| 7 | Read **Baseline vs optimized** and **Trade-offs to review** | Measured changes, including the ones that got worse |
| 8 | **Review in Approvals**: look for a release button | There is none before approval |
| 9 | Enter your name, **Approve**, then **Release to shop floor** | Status Released, marked as a simulated dispatch |
| 10 | **Reports**: PDF, XLSX, CSV; then **Audit trail** | Three files; your import, approval, release and downloads are listed |
| 11 | **Factory data**: select the demo plant. **Optimization**: shift deadlines to -8 h and demand to ×1.30, run | Another result: a different plan, or an honest "infeasible" or "no plan found" with the reason |

**Without internet:** run step 4 offline. Both agents show a warning with the failed call, and no CO2e value is invented.

**Automatic check** (about 2 minutes, own database): `START_DEMO.bat -Check`. It recomputes energy, cost and CO2e outside the application code.
