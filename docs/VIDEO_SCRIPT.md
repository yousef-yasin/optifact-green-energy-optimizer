# Demo video script (9 minutes; limit 10)

**Before recording.** Close other programs and check that at least 3 GB of memory is free if the language model should appear. Run `START_DEMO.bat -Check` once, then `START_DEMO.bat`. Set the time limit to 20 s. Record at 1920×1080. Do one full practice run. Do not cut the agent run: speed it up only with a visible "2×" label.

| Time | On screen | Say | Speaker (1, 4 = Team Member 1; 2, 3 = Team Member 2) |
| --- | --- | --- | --- |
| 0:00–0:40 | Title, then Overview | The problem: electricity prices change during the day and machines differ in efficiency, but schedules ignore both. OPTIFACT plans for energy, cost and waste. The demo plant is synthetic. | 1 |
| 0:40–1:30 | Agent table from the technical description | Eight agents in a fixed order. CP-SAT calculates, a separate agent checks, a person decides. | 1 |
| 1:30–2:20 | Factory data → import the **invalid** workbook | The server names the wrong rows and stores nothing. | 2 |
| 2:20–3:00 | Change an order, name the plant, set today as horizon start, save | New data becomes a new data set. The mission will use these numbers. | 2 |
| 3:00–4:10 | Optimization → Run; agents progress live | Explain each agent as it runs. This is the real run. | 2 |
| 4:10–5:10 | Evidence of both external tools; open one `request_url` | Two public services really answered: carbon intensity and weather. Show HTTP 200 and the fingerprint. | 3 |
| 5:10–6:20 | Baseline vs optimized, solver result, trade-offs | Read the numbers **on screen**. Mention what got worse and the solver gap. `FEASIBLE` is not `OPTIMAL`. | 3 |
| 6:20–7:20 | Approvals: no release button; approve with a name; release | Nothing is released without a person. The release is simulated and controls no machine. | 4 |
| 7:20–8:10 | Reports: open the PDF and XLSX; Audit trail | Every import, decision and release is recorded. | 4 |
| 8:10–8:40 | Run again with another demand or deadline | Different input, different result, or an honest "infeasible". | 4 |
| 8:40–9:00 | Closing screen | Limits: synthetic data, no login, no factory connection. Next step: a pilot with real meter data. | 1 |

**Do not say:** "saved" without "simulated"; "optimal" when the status is `FEASIBLE`; "the AI calculated the schedule" (the solver did); that the language model ran if the plan says it was skipped.
