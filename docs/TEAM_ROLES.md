# Presentation roles

Written for four people. With fewer, combine 1 with 4 and 2 with 3. Fill in the names.

| Role | Name | Presents | Must be able to answer |
| --- | --- | --- | --- |
| 1 Lead | ______ | Problem, idea, closing | Who needs this? What is simulated? What comes next? |
| 2 Data and agents | ______ | Factory data, live agent run | Why eight agents? What happens when one fails? Why a fixed order? |
| 3 Optimization and tools | ______ | Evidence, results, trade-offs | How does CP-SAT work here? What is the baseline? What does the gap mean? Why does shifting load not lower CO2e? |
| 4 Control and quality | ______ | Approval, release, reports, audit | How is release blocked? How was it tested? What is missing for real use? |

**On the day:** one person controls the computer and another speaks. Start 10 minutes early with `START_DEMO.bat -Check`. Backup: the recorded video and the reports from that check in `.demo\check-...`.

## Likely questions

- **Is this only a chatbot?** No. A solver calculates the plan. The optional model only chooses which verified sentences to highlight.
- **Are the savings real?** No. They are simulated against an earliest-due-date plan on synthetic data.
- **What if the internet fails?** The agents record the failure and continue without CO2e and weather.
- **Can it control machines?** No. Release stores a simulated dispatch list.
