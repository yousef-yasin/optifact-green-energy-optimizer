# Data sources

**No real personal data.** Customers are named "Customer A (fictional)" and so on; there are no people, e-mail addresses or real companies in the data. Reviewer names typed during a demo are stored only in the local disposable database.

| Data | Source | Real or synthetic | Used for | Licence |
| --- | --- | --- | --- | --- |
| Plant, orders, machines, materials, maintenance (`datasets/demo_factory`) | Written for this project by `scripts/generate_demo_dataset.py` | **Synthetic.** No real factory or customer | All demo missions | Project |
| Electricity tariff in the demo plant | Illustrative values by the project | **Synthetic.** Not an official Jordanian tariff | Cost and peak terms | Project |
| Judge workbooks (`datasets/judge_inputs`) | Copies of the demo plant from `scripts/build_submission_files.py` | Synthetic | Changed-input and invalid-input tests | Project |
| Carbon intensity of electricity | [Our World in Data](https://ourworldindata.org/grapher/carbon-intensity-electricity), original data by [Ember](https://ember-energy.org) | **Real**, fetched live in each mission | CO2e estimate of both plans | CC BY 4.0 |
| Hourly temperature and solar radiation | [Open-Meteo](https://open-meteo.com) forecast or historical archive | **Real** service, modelled weather, fetched live in each mission | Reviewer information | CC BY 4.0; free API for non-commercial use |
| Data entered or imported by a user | The user | As stated by the user in `is_synthetic` | That user's missions | The user's |

## How to read the external values

- **Carbon intensity** is a yearly national average over the life cycle of electricity generation. It does not change by hour, so CO2e falls only when total kWh falls; moving work to another hour does not change it. The service may carry a value forward from an earlier year, and OPTIFACT shows the original year.
- **Weather** comes from the forecast service when the horizon is recent or at most 15 days ahead, and from the historical archive for older dates. The demo horizon (5 to 7 January 2026) therefore uses archive data. Set a current horizon start under **Factory data** for a live forecast. Weather does not influence the optimization.
- The demo site is fictional. It uses the coordinates of Amman and the country code `JOR` so that both services can answer.

## What is sent

Only the country code, or the coordinates and dates. Orders, customers, names and plans are never sent. `OPTIFACT_EXTERNAL_TOOLS=off` (or `START_DEMO.bat -Offline`) disables both services.

## Factory workbook format

Download it under **Factory data → Download as Excel**. Sheets: `factory`, `machines`, `products`, `routings`, `orders`, `materials`, `deliveries`, `tariff`, `downtimes`, `changeovers`. Units are part of the column names (`_kw`, `_kg`, `_hour`, `_jod_per_kwh`). Hours count from `horizon_start`; tariff hours are clock hours from 0 to 24 and must cover the whole day. Limits: 5 MB, 2,000 rows per sheet.
