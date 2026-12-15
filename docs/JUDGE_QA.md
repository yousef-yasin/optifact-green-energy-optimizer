# Technical Q&A for the judging session

Short, accurate answers. If you don't know, say so and show the evidence on screen.

**What does OPTIFACT do?** It plans a factory's production so that it uses less electricity, costs less and wastes less material, checks the plan independently, and waits for a person to approve it before a simulated release.

**Is it just a chatbot?** No. The schedule comes from the OR-Tools CP-SAT solver. The local model only chooses which verified sentences to highlight, and it can be switched off.

**Why eight agents and a fixed order?** Each step needs the previous result: data, checks, energy, operations, solving, validation, explanation, approval. A fixed order is easy to audit. The agents still decide outcomes: bad data stops the run, an impossible mission is reported, and a failed validation blocks approval.

**What is goal decomposition here?** A mission becomes eight agent tasks, and the orders become operations (forming and finishing) with machine options and time windows. The demo plant has 14 orders, 28 operations and 62 machine options.

**What does the solver optimize?** A weighted sum of electricity cost at time-of-use prices, total kWh, kWh in peak hours and material waste. The user sets the weights. The rules: deadlines, machine choice, no overlaps, changeovers, maintenance, staffing and material stock.

**FEASIBLE or OPTIMAL?** Usually FEASIBLE within the time limit: a valid plan with a proven gap to the best possible. We show the gap and never call it optimal.

**What is the baseline?** Earliest-due-date dispatching on the same data and rules, which is how a planner typically works without the tool. It is simulated, not historical.

**Are the savings real?** They are simulated on a synthetic plant. Energy and cost are recomputed independently of the solver code to make sure the numbers are consistent.

**Which external tools, and why?** Our World in Data (Ember) for the country's grid carbon intensity, which turns kWh into CO2e with a source. Open-Meteo for weather on the planned days, which is advice for the reviewer. Both are free and keyless, and the request address, HTTP status and SHA-256 of each answer are shown.

**What if the internet is down?** The failed call is stored, the agent shows a warning, and the plan has no CO2e or weather. Nothing is made up.

**Why doesn't moving work to cheap hours lower CO2e?** The carbon factor is a yearly national average, so CO2e falls only when total kWh falls. Hourly factors would be a later improvement.

**How is approval enforced?** In the backend: a release before approval returns HTTP 409, and a plan can be released only once. The interface also hides the button. Every step is in the audit log.

**What happens with a bad file?** All problems are listed together with row and field, and nothing is stored. A good file becomes a new data set; the old ones stay unchanged.

**Which model, and why local?** `llama3.2:3b` via Ollama: about 2 GB, free, and no factory data leaves the computer. Without 3 GB of free memory it is skipped, and the plan says so.

**What does it cost per month?** About 7 JOD for the electricity of an always-on office PC. Software, data and model cost nothing. A commercial weather subscription is not included.

**How big a factory can it handle?** It is tested with 6 machines, 14 orders and 72 hours, solved in 20–30 s. Larger plants are not tested yet.

**What are the limits?** No login; release is simulated; synthetic data and an illustrative tariff; one mission at a time; PDF reports can't print Arabic letters.

**What comes next?** A pilot with real meter data, user login, and a connector to the factory's planning system.
