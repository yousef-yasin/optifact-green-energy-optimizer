# OPTIFACT: an agent system for greener factory schedules

**Problem.** A factory pays different electricity prices during the day, and the same product needs more or less energy depending on the machine. Planners usually schedule by due date and ignore both. OPTIFACT turns factory data into a schedule that uses less energy, costs less and wastes less material, checks it independently, and asks a person before anything is released. The bundled plant is synthetic, all savings are simulated, and no machine is controlled.

## 1. Agent workflow

An orchestrator runs eight agents in a fixed order. Seven run in their own process with a timeout; the last one writes the plans. Every run and tool call is stored with its input, output, duration and error, and is shown in the interface.

| Agent | What it does | Tools it calls |
| --- | --- | --- |
| 1 Factory Intelligence | Builds the plant model, finds the bottleneck | Capacity calculation; **Open-Meteo** (external) |
| 2 Data Quality | Checks schema, references, tariff, time windows, materials | Rule checks; blocks on critical errors |
| 3 Energy Intelligence | Analyses tariff, machine efficiency and minimum energy | Calculations; **Our World in Data** (external) |
| 4 Production Planning | Turns orders into operations with machine options | Problem builder |
| 5 Optimization | Computes the baseline and the optimized plan | **Google OR-Tools CP-SAT** |
| 6 Independent Validation | Recomputes 12 checks without using the solver model | Validator |
| 7 Decision Explanation | Compares plans, states trade-offs, writes the briefing | Calculations; optional local **Ollama** model |
| 8 Human Approval | Stores the plan and locks release until a person decides | Approval state machine |

The order is fixed on purpose: each agent needs the result of the one before, and a fixed order is easy to audit. Agents still decide the outcome. Critical data errors stop the run before the solver, an infeasible problem skips validation and is explained, and a failed validation makes approval impossible.

## 2. Optimization model

Each order has a forming and a finishing operation on a 15-minute grid. CP-SAT chooses a machine and a start time for each operation.

- **Constraints:** one machine per operation, no overlaps, release times and deadlines, forming before finishing with a transfer time, sequence-dependent changeovers, maintenance and unstaffed windows, and material stock with timed deliveries.
- **Objective:** a weighted sum of electricity cost at the time-of-use tariff, total kWh, peak-period kWh and material waste. The user sets the weights. CO2e and weather are reported but are not part of the objective.
- **Baseline:** earliest-due-date dispatching on the same data and under the same rules. It is a simulated reference, not historical data.

**Why CP-SAT:** scheduling with machine choice, sequences and time windows is a combinatorial problem. CP-SAT is free, handles these constraints exactly and reports a proven bound. A language model cannot guarantee a valid schedule.

The solver status is always shown as returned. `FEASIBLE` means valid but not proven optimal, and the gap to the proven bound is displayed.

## 3. External tools

Both services are public and need no key. Only a country code, or coordinates and dates, are sent.

- **Our World in Data (Ember)** supplies the yearly carbon intensity of the country's electricity. The factor is applied to both plans, so CO2e appears only with a documented source.
- **Open-Meteo** supplies hourly temperature and sunshine for the planning horizon. The briefing reports how much of the plan's energy falls in sunny or hot hours. This is advice for the reviewer.

**Why these two:** CO2e needs a sourced factor for the plant's country, and a reviewer needs the site conditions for the planned days. Both services are free, keyless and licensed CC BY 4.0, and they need no personal or company data.

The trace keeps the request address, HTTP status, size, time and SHA-256 of each answer. If a service fails, the error is recorded, the agent shows a warning, and the mission continues without that information. No stored value is substituted.

## 4. Role of the language model

The optional model runs locally through Ollama (`llama3.2:3b`). It selects which verified sentences to highlight; the application copies those sentences exactly and keeps the full text. It never produces numbers, schedules, validation results or approvals. **Why this model:** it is small enough for a normal office computer (about 2 GB), runs offline at no cost, and sends no factory data outside. Verified on 15 December 2026: the model answered and the plan was marked `source: llm`. Without the model, or with too little free memory, the calculated text is used and the plan says so.

## 5. Human control, audit and reports

A plan can be approved, changed or rejected by a named reviewer. A changed plan is calculated and validated again, and an invalid plan cannot be approved. Release is refused before approval and is possible only once. It stores a dispatch list marked `RELEASED_SIMULATED`. Data imports, missions, decisions, refusals, releases and reports are written to an audit log. Reports are available as PDF, XLSX and CSV.

## 6. Data

Users edit orders, tariff and horizon on screen, or import one Excel workbook with the complete factory. The server reports all format errors together with sheet row and field, then checks references between tables. Accepted data is stored as a new data set, so earlier missions stay reproducible.

## 7. Example result

Synthetic demo plant: 6 machines, 14 orders, 72 hours; 30-second solver limit with 4 workers. Results vary slightly between runs because the solver stops at a time limit.

| Measure | Baseline | Optimized | Change |
| --- | --- | --- | --- |
| Electricity | 9,689 kWh | 9,034 kWh | -6.8% |
| Electricity cost | 927 JOD | 770 JOD | -17.0% |
| Peak-period energy | 1,695 kWh | 433 kWh | -74.5% |
| Material waste | 219 kg | 169 kg | -22.6% |
| Estimated CO2e | 5,133 kg | 4,786 kg | -6.8% |
| Highest 15-minute demand | 268 kW | 284 kW | **+6.0% (worse)** |
| Time to finish all orders | 61 h | 65 h | **+6.6% (worse)** |

The solver status was `FEASIBLE` with a gap of 27.9%, so this plan is valid but better ones may exist. All orders were on time in the optimized plan.

## 8. Monthly cost (estimate)

| Item | Per month | Assumption |
| --- | --- | --- |
| Software and licences | 0 JOD | Open-source; Llama 3.2 under Meta's community licence |
| External data | 0 JOD | Free tiers; Open-Meteo's free tier is for non-commercial use, and a commercial subscription is not included |
| Language model | 0 JOD | Runs locally; no paid API |
| Computer | 0 JOD extra | An existing Windows PC with 16 GB of memory |
| Electricity for that PC | about 7 JOD | 100 W all month = 72 kWh × 0.10 JOD/kWh |

Total: about 7 JOD per month for an always-on pilot. Not included: staff time, a commercial weather plan, and connecting real factory systems.

## 9. Technology and limits

React and TypeScript interface; Python, FastAPI and SQLite backend; OR-Tools 9.15. An end-to-end script repeats the whole workflow on a disposable database and recomputes energy, cost and CO2e independently. Current limits: no login, so reviewer names are not verified; one mission at a time; the bundled tariff is illustrative; no connection to real factory systems; PDF reports cannot print Arabic letters.
