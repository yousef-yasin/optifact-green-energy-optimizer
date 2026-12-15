// Full demo rehearsal in a real browser against a RUNNING OPTIFACT server (real agents, solver, database and web services).
// It writes to that server's database, so start the server with START_DEMO.bat, which always uses a disposable one.
//   node tests/e2e/rehearsal.mjs http://127.0.0.1:8010
// Env: CHROME_PATH, E2E_OUT (screenshots, reports, Chrome profile; default: OS temp), TIME_LIMIT (solver seconds, default 20).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = process.argv[2] ?? "http://127.0.0.1:8010";
const out = path.resolve(process.env.E2E_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "optifact-rehearsal-")));
fs.mkdirSync(out, { recursive: true });
const chromePath = process.env.CHROME_PATH ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p));
if (!chromePath) { console.error("No Chrome/Edge found — set CHROME_PATH"); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (p) => { const r = await fetch(BASE + p); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json(); };
let count = 0;
const ok = (c, m) => { if (!c) throw new Error(m); count++; console.log(`  ok  ${m}`); };

await api("/api/health");
const PORT = 9336, chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(out, `profile-${Date.now()}`)}`, "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
let code = 0;
try {
  let url; for (let i = 0; i < 80 && !url; i++) { try { url = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === "page")?.webSocketDebuggerUrl; } catch { /* starting */ } await sleep(250); }
  if (!url) throw new Error("Chrome DevTools endpoint not reachable");
  const ws = new WebSocket(url); await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const pending = new Map(), errors = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p?.rej(new Error(d.error.message)) : p?.res(d.result); }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text); return r.result.value; };
  await send("Page.enable"); await send("Runtime.enable");
  const size = (height) => send("Emulation.setDeviceMetricsOverride", { width: 1440, height, deviceScaleFactor: 1, mobile: false });
  await size(1000);
  const HELP = `window.$wait=async(f,ms=15000)=>{const t=Date.now();while(Date.now()-t<ms){try{const v=f();if(v)return v}catch{}await new Promise(r=>setTimeout(r,80))}throw new Error('timeout '+String(f).slice(0,140))};
window.$click=(s,x)=>{const e=[...document.querySelectorAll(s)].find(e=>!x||e.textContent.trim().startsWith(x));if(!e)throw new Error('missing '+s+' '+(x??''));e.click()};
window.$set=(s,v)=>{const e=document.querySelector(s);if(!e)throw new Error('missing '+s);const p=e.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(p.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));e.dispatchEvent(new FocusEvent('focusout',{bubbles:true}))};`;
  const go = async (p, ready) => { await send("Page.navigate", { url: BASE + p }); await sleep(300); await ev(`await new Promise(r=>document.readyState==='complete'?r():addEventListener('load',r));${HELP}await $wait(()=>${ready})`); };
  const shot = async (n) => { const h = await ev("return document.documentElement.scrollHeight"); await size(Math.min(5000, Math.max(1000, h))); await sleep(700); fs.writeFileSync(path.join(out, `${n}.png`), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")); await size(1000); };

  console.log("\n[1] Enter factory data");
  await go("/data", "document.querySelector('[data-testid=orders] tbody tr')");
  const before = await api("/api/datasets");
  await ev("$set('[data-testid=orders] [aria-label=\"Quantity 1\"]','-5');await new Promise(r=>setTimeout(r,100));$click('main button','Check and save')");
  const refused = await ev("return (await $wait(()=>document.querySelector('[data-testid=data-errors]'))).innerText");
  ok(/SO-101.*quantity_units/s.test(refused), `an invalid quantity is refused on screen: ${refused.split("\n").pop()}`);
  ok((await api("/api/datasets")).length === before.length, "nothing was stored for it");
  await shot("1-invalid-input");
  await ev("$set('#fd-name','Rehearsal plant');$set('[data-testid=orders] [aria-label=\"Quantity 1\"]','70000');await new Promise(r=>setTimeout(r,100));$click('main button','Check and save')");
  await ev("await $wait(()=>document.querySelector('[data-testid=data-saved]'))");
  const ds = (await api("/api/datasets")).find((d) => d.name === "Rehearsal plant" && !before.some((b) => b.id === d.id));
  ok(ds && (await api(`/api/datasets/${ds.id}`)).orders[0].quantity_units === 70000, `the edited data is stored as new data set ${ds?.id}`);
  await ev("await $wait(()=>document.querySelector('header').innerText.includes('Rehearsal plant'))");
  ok(true, "every page now shows the new plant");
  await shot("2-factory-data");

  console.log("\n[2] Run the eight agents");
  await go("/optimization", "document.querySelector('#tl')&&document.querySelectorAll('main ol li').length>=8");
  await ev(`$set('#tl','${process.env.TIME_LIMIT ?? 20}');await new Promise(r=>setTimeout(r,100));$click('main button','Run optimization')`);
  const seen = [];
  for (let i = 0; i < 900; i++) {
    const s = await ev("return {run:[...document.querySelectorAll('li[data-state=running]')].map(e=>e.innerText.split('\\n')[0]),done:document.body.innerText.includes('Agent results'),err:document.querySelector('main [role=alert]')?.innerText}");
    for (const n of s.run) if (seen.at(-1) !== n) { seen.push(n); console.log(`      running: ${n}`); if (n.startsWith("Optimization")) await shot("3-agents-running"); }
    if (s.err) throw new Error(`the run failed: ${s.err}`);
    if (s.done) break;
    await sleep(200);
  }
  const mission = (await api(`/api/missions?dataset_id=${ds.id}`))[0], trace = await api(`/api/missions/${mission.id}/trace`);
  ok(mission.dataset_id === ds.id && mission.status === "AWAITING_APPROVAL", `mission ${mission.id} used the new data and waits for approval`);
  const order = seen.map((n) => trace.pipeline.findIndex((p) => n.startsWith(p)));
  ok(seen.length >= 1 && order.every((x, i) => x >= 0 && (!i || x > order[i - 1])), `live progress was shown in pipeline order (${seen.length} stages seen running)`);
  ok(await ev("return document.querySelectorAll('main li[data-state=completed],main li[data-state=warning]').length===8"), "all eight agents are shown as finished");

  console.log("\n[3] Evidence of the external tools");
  await ev("document.querySelectorAll('[data-testid=agent-evidence]').forEach(d=>d.open=true)");
  const services = await ev("return [...document.querySelectorAll('[data-external]')].map(e=>[e.dataset.external,e.innerText])");
  for (const s of ["Open-Meteo", "Our World in Data"]) ok(services.some(([n, t]) => n === s && /"http_status": 200/.test(t) && /sha256/.test(t)), `${s}: request, HTTP 200 and answer fingerprint are on screen`);
  console.log(`      local model: ${services.some(([n]) => n === "Ollama") ? "Ollama answered" : "not used in this run"}`);
  await shot("4-results-and-evidence");

  console.log("\n[4] Trade-offs and human approval");
  const planId = (await api(`/api/missions/${mission.id}`)).active_plan_id;
  const early = await fetch(`${BASE}/api/plans/${planId}/execute`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actor: "rehearsal" }) });
  ok(early.status === 409, "release before approval is refused (HTTP 409)");
  await go(`/approvals?plan=${planId}`, "document.querySelector('#rev')&&document.body.innerText.includes('12/12 checks passed')");
  ok(await ev("return !document.querySelector('#rel')"), "the release button is not offered before approval");
  const text = await ev("return document.querySelector('main').innerText");
  ok(/Baseline/.test(text) && /Estimated CO2e/.test(text), "baseline comparison and CO2e estimate are shown");
  console.log(`      trade-offs shown: ${/Trade-offs to review/.test(text) ? text.split("Trade-offs to review")[1].split("These metrics")[0].trim().replace(/\s+/g, " ") : "none in this plan"}`);
  await shot("5-approval");
  await ev("$set('#rev','Rehearsal Reviewer');$set('#cmt','Cost and energy gains justify the trade-offs.');await new Promise(r=>setTimeout(r,100));$click('main button','Approve')");
  await ev("await $wait(()=>document.querySelector('#rel'))");
  ok((await api(`/api/plans/${planId}`)).plan.status === "APPROVED", "the named approval is stored");
  await ev("$set('#rel','Rehearsal Shift Lead');await new Promise(r=>setTimeout(r,100));$click('main button','Release to shop floor')");
  await ev("await $wait(()=>document.body.innerText.includes('simulated dispatch'))");
  const released = await api(`/api/plans/${planId}`);
  ok(released.plan.status === "EXECUTED" && released.execution.status === "RELEASED_SIMULATED" && released.execution.impact.simulated === true, "the release is stored and marked as simulated");
  await shot("6-released");

  console.log("\n[5] Reports and audit trail");
  await go("/reports", "[...document.querySelectorAll('main button')].some(b=>b.textContent.trim()==='PDF')");
  for (const [fmt, magic] of [["pdf", "%PDF"], ["xlsx", "PK"], ["csv", "# OPTIFACT"]]) {
    const r = await fetch(`${BASE}/api/plans/${planId}/report.${fmt}`), b = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(path.join(out, `report.${fmt}`), b);
    ok(r.ok && b.subarray(0, 12).toString().startsWith(magic), `${fmt.toUpperCase()} report (${b.length.toLocaleString("en-US")} bytes)`);
  }
  await shot("7-reports");
  await ev("$click('[role=group] button','Audit trail');await $wait(()=>document.querySelector('main tbody')?.innerText.includes('REPORT_GENERATED'))");
  const audit = await ev("return document.querySelector('main table').innerText");
  for (const e of ["DATASET_IMPORTED", "MISSION_CREATED", "APPROVAL_REQUESTED", "EXECUTION_BLOCKED", "PLAN_APPROVED", "PLAN_EXECUTED", "REPORT_GENERATED"]) ok(audit.includes(e), `audit trail shows ${e}`);
  await shot("8-audit");
  ok(errors.length === 0, `no page errors ${errors.slice(0, 2).join(" | ")}`);
  console.log(`\nRehearsal complete: ${count} checks passed. Screenshots and reports: ${out}`);
  try { await Promise.race([send("Browser.close"), sleep(2000)]); } catch { /* closing */ }
} catch (e) { console.error(`\nFAIL  ${e.message}\nArtifacts: ${out}`); code = 1; }
chrome.kill(); process.exit(code);
