// Browser E2E suite: drives real headless Chrome over the DevTools protocol (no extra deps)
// against the mock-data production build served by `vite preview`.
//   npm run build:mock && npm run test:e2e
// Env: CHROME_PATH (auto-detected on Windows/macOS/Linux), E2E_BASE_URL (skip preview server),
//      E2E_OUT (screenshots/downloads dir, default: OS temp).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = process.env.E2E_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "optifact-e2e-"));
const dl = path.join(out, "downloads");
fs.mkdirSync(dl, { recursive: true });
for (const f of fs.readdirSync(dl)) fs.unlinkSync(path.join(dl, f));

const chrome = process.env.CHROME_PATH ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].find((p) => fs.existsSync(p));
if (!chrome) { console.error("No Chrome/Edge found — set CHROME_PATH"); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
let BASE = process.env.E2E_BASE_URL;
if (!BASE) {
  if (!fs.existsSync(path.join(root, "dist-mock", "index.html"))) { console.error("dist-mock/ missing — run `npm run build:mock` first"); process.exit(2); }
  const port = 4179;
  children.push(spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "preview", "--outDir", "dist-mock", "--port", String(port), "--strictPort"], { cwd: root, stdio: "ignore" }));
  BASE = `http://localhost:${port}`;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await sleep(250); }
}

const DEBUG_PORT = 9333;
children.push(spawn(chrome, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${path.join(out, "profile")}`, "--window-size=1440,1000", "about:blank"], { stdio: "ignore" }));
const cleanup = () => { for (const c of children) try { c.kill(); } catch { /* gone */ } };
process.on("exit", cleanup);

let ws, id = 0;
const pending = new Map(); const errors = [];
async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try { const t = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json(); const pg = t.find((x) => x.type === "page"); if (pg) return pg.webSocketDebuggerUrl; } catch { /* starting */ }
    await sleep(250);
  }
  throw new Error("Chrome DevTools endpoint not reachable");
}
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expr) {
  const r = await send("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
  return r.result.value;
}
const results = [];
async function test(name, fn) {
  const t = Date.now();
  try { await fn(); results.push(["PASS", name, `${Date.now() - t} ms`]); } catch (e) { results.push(["FAIL", name, e.message]); await shot(`fail-${results.length}`).catch(() => {}); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const H = `
window.$t = (sel, txt) => [...document.querySelectorAll(sel)].find(e => e.textContent.trim().includes(txt));
window.$click = (sel, txt) => { const e = txt ? $t(sel, txt) : document.querySelector(sel); if (!e) throw new Error('missing '+sel+' '+(txt||'')); e.click(); return true; };
window.$seg = (txt) => $click('[role=group] button[aria-pressed]', txt);
window.$on = (txt) => $t('[role=group] button[aria-pressed]', txt)?.getAttribute('aria-pressed') === 'true';
window.$type = (sel, v) => { const e = document.querySelector(sel); if (!e) throw new Error('missing '+sel); const proto = e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype: e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto,'value').set.call(e, v); e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true})); return true; };
window.$wait = async (fn, ms=10000) => { const t=Date.now(); while(Date.now()-t<ms){ try{ const v=fn(); if(v) return v; }catch{} await new Promise(r=>setTimeout(r,80)); } throw new Error('timeout: '+fn.toString().slice(6,140)); };
window.$text = () => document.body.innerText;
window.$sleep = (ms) => new Promise(r=>setTimeout(r,ms));
`;
async function go(p) {
  await send("Page.navigate", { url: BASE + p });
  await sleep(250);
  await ev(`await new Promise(r=>{ if(document.readyState==='complete') r(); else addEventListener('load', r); }); return 1;`);
  await ev(H + "return 1;");
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(r.data, "base64"));
}
const setStore = (key, value) => ev(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)}); return 1;`);
const fastDemo = `localStorage.setItem('optifact.settings', JSON.stringify({v:2,savedAt:new Date().toISOString(),data:{demoLatencyMs:50}})); return 1;`;

ws = new WebSocket(await wsUrl());
await new Promise((r) => ws.addEventListener("open", r));
ws.addEventListener("message", (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
  if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value ?? a.description).join(" "));
});
await send("Page.enable"); await send("Runtime.enable");
await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dl });
await go("/"); await ev(`localStorage.clear(); ${fastDemo}`);

// ── navigation & pages ─────────────────────────────────────────────────────
await test("Navigation: every sidebar link renders its page and sets the document title", async () => {
  await go("/");
  for (const [label, heading] of [["Optimization", "Plan a greener"], ["Assets", "Industrial equipment"], ["Analytics", "Consumption & comparisons"], ["Reports", "Reports & audit"], ["Approvals", "Approvals"], ["Settings", "Workspace configuration"], ["Overview", "Energy performance"]]) {
    await ev(`$click('aside nav a', ${JSON.stringify(label)}); await $wait(()=>document.querySelector('main h1')?.textContent.includes(${JSON.stringify(heading)}) && document.title.startsWith(${JSON.stringify(label)})); return 1;`);
  }
});
await test("Unknown route shows 404 with a working link home", async () => {
  await go("/nope");
  await ev(`await $wait(()=>$text().includes('Page not found')); $click('main a','Back to overview'); await $wait(()=>location.pathname==='/' && $text().includes('Energy performance')); return 1;`);
});
await test("Overview: synthetic labelling, range toggle, charts render, accessible chart summary", async () => {
  await go("/");
  await ev(`await $wait(()=>$text().includes('Equipment status'));
    const tx=$text().toLowerCase(); for (const l of ['simulated plant load','synthetic data','simulated savings','simulated telemetry']) if(!tx.includes(l)) throw new Error('missing label: '+l);
    $seg('72 h horizon'); await $wait(()=>$on('72 h horizon'));
    await $wait(()=>document.querySelectorAll('.recharts-area-curve').length>=2);
    await $wait(()=>/optimized [\\d,]+ kWh versus baseline/.test(document.querySelector('[role=img][aria-label*="Hourly load"]').getAttribute('aria-label'))); return 1;`);
  await shot("desktop-overview");
});
await test("Assets: filter, search, empty state, sort, drawer focus + Esc returns focus", async () => {
  await go("/assets");
  await ev(`await $wait(()=>$text().includes('IM-01'));
    $seg('Finishing'); await $wait(()=>!document.querySelector('main ul').innerText.includes('IM-01') && document.querySelector('main ul').innerText.includes('PK-01'));
    $seg('All'); $type('input[aria-label="Search assets"]','servo'); await $wait(()=>{const t=document.querySelector('main ul').innerText; return t.includes('IM-02') && !t.includes('BM-01');});
    $type('input[aria-label="Search assets"]','zzz'); await $wait(()=>$text().includes('No assets match'));
    $type('input[aria-label="Search assets"]',''); $type('select[aria-label="Sort assets"]','age'); await $wait(()=>document.querySelector('main ul li button').innerText.includes('IM-01'));
    const opener=document.querySelector('main ul li button'); opener.focus(); opener.click();
    await $wait(()=>document.querySelector('[role=dialog]')?.innerText.includes('Product routings') && document.activeElement?.getAttribute('aria-label')==='Close panel');
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await $wait(()=>!document.querySelector('[role=dialog]') && document.activeElement===opener); return 1;`);
});
await test("Analytics: day range, plan picker, chart/table toggle", async () => {
  await go("/analytics");
  await ev(`await $wait(()=>$text().includes('Consumption by asset'));
    $seg('Day 2'); await $wait(()=>$on('Day 2'));
    const sel=document.querySelector('select[aria-label="Plan to analyse"]'); await $wait(()=>sel.options.length>2); $type('select[aria-label="Plan to analyse"]', sel.options[2].value);
    await $wait(()=>$text().includes(sel.options[2].value));
    $click('main button','Table'); await $wait(()=>document.querySelector('main table')?.innerText.includes('IM-02'));
    $click('main button','Chart'); await $wait(()=>document.querySelectorAll('.recharts-area').length>=6); return 1;`);
});

// ── optimization, approvals, persistence ───────────────────────────────────
await test("Optimization: preset, sliders, free-typing number field, run → result → schedule", async () => {
  await go("/optimization");
  await ev(`await $wait(()=>$text().includes('Scenario history'));
    $click('main button','Peak shaving'); await $wait(()=>document.querySelector('#sc-name').value==='Peak shaving');
    $type('#sc-name','E2E persisted scenario'); $type('input[aria-label="Peak demand"]','0.9');
    const tl=document.querySelector('#tl'); $type('#tl',''); await $sleep(50); if(tl.value!=='') throw new Error('number field jumped while empty');
    $type('#tl','999'); tl.dispatchEvent(new FocusEvent('blur')); tl.dispatchEvent(new FocusEvent('focusout',{bubbles:true})); await $wait(()=>tl.value==='300');
    $click('main button','Run optimization'); await $wait(()=>$text().includes('Agent pipeline'));
    await $wait(()=>$text().includes('E2E persisted scenario') && $text().includes('Baseline vs optimized') && $text().includes('(simulated)'), 20000);
    $seg('Schedule'); await $wait(()=>document.querySelectorAll('main button[aria-label*=" on IM-"]').length>10); return 1;`);
  await shot("desktop-optimization");
});
await test("Optimization: invalid scenario is flagged and not routed for approval", async () => {
  await ev(`$click('main button','Demand surge +15%'); await $sleep(50); $click('main button','Run optimization'); await $wait(()=>$text().includes('Failed validation'), 20000); return 1;`);
});
await test("Persistence: new scenario survives a full reload", async () => {
  await go("/optimization");
  await ev(`await $wait(()=>[...document.querySelectorAll('main tr')].some(r=>r.innerText.includes('E2E persisted scenario'))); return 1;`);
});
await test("Approvals: reject requires a comment, then rejects; decision survives reload", async () => {
  await go("/approvals");
  const rid = await ev(`await $wait(()=>$text().includes('Your decision'));
    const id=new URLSearchParams(location.search).get('plan');
    if(document.querySelector('#rev').value!=='') throw new Error('reviewer is pre-filled');
    $click('main button','Approve'); await $wait(()=>document.querySelector('[role=alert]')?.textContent.includes('Enter the reviewer name'));
    $type('#rev','E2E Reviewer'); $click('main button','Reject'); await $wait(()=>document.querySelector('[role=alert]')?.textContent.includes('Explain why'));
    $type('#cmt','E2E: violates tooling window'); $click('main button','Reject');
    await $wait(()=>$text().includes('Decision record') && $text().includes('E2E: violates tooling window')); return id;`);
  await go(`/approvals?plan=${rid}`);
  await ev(`await $wait(()=>$text().includes('Decision record') && $text().includes('E2E: violates tooling window')); return 1;`);
});
await test("Approvals: modify creates a re-validated version (invalid keeps the original pending)", async () => {
  await go("/approvals");
  const m = await ev(`$seg('Pending'); await $wait(()=>$text().includes('Your decision'));
    const before=new URLSearchParams(location.search).get('plan');
    $click('main button','Modify'); await $wait(()=>document.querySelector('#op'));
    const mm=document.querySelector('#mm'); const other=[...mm.options].find(o=>o.value!==mm.value); if(!other) throw new Error('no alternative machine');
    $type('#mm', other.value); $type('#rev','E2E Reviewer'); $type('#cmt','E2E modify'); $click('main button','Create modified version');
    await $wait(()=>{const s=new URLSearchParams(location.search).get('plan'); return s && s!==before;});
    await $wait(()=>$text().includes('Reviewer modification'));
    return {before, after:new URLSearchParams(location.search).get('plan'), invalid:$text().includes('failed validation')};`);
  results.push(["INFO", `modify ${m.before} → ${m.after}: ${m.invalid ? "INVALID, original kept pending" : "pending approval"}`]);
});
await test("Approvals: approve → release; release survives reload and drives the Overview", async () => {
  await go("/approvals");
  const pid = await ev(`$seg('Pending'); await $wait(()=>$text().includes('Your decision'));
    const id=new URLSearchParams(location.search).get('plan');
    $type('#rev','E2E Reviewer'); $click('main button','Approve'); await $wait(()=>$text().includes('Release to shop floor'));
    if(!$t('main button','Release to shop floor').disabled) throw new Error('release needs a name'); $type('#rel','E2E Releaser'); await $wait(()=>!$t('main button','Release to shop floor').disabled);
    $click('main button','Release to shop floor'); await $wait(()=>$text().includes('simulated dispatch'));
    $seg('Decided'); await $wait(()=>$on('Decided')); return id;`);
  await go("/");
  await ev(`await $wait(()=>$text().includes('Active plan ${pid}')); return 1;`);
});
await test("Reports: search, select, plan CSV + audit CSV download with expected content", async () => {
  await go("/reports");
  await ev(`await $wait(()=>$text().includes('Key performance indicators'));
    $type('input[aria-label="Search reports"]','Balanced'); await $wait(()=>document.querySelectorAll('main ul li').length>=1);
    $click('main ul li button'); await $wait(()=>$text().includes('Balanced:') && $text().includes('simulated electricity cost'));
    $click('main button','CSV'); return 1;`);
  await sleep(1200);
  await ev(`$seg('Audit trail'); await $wait(()=>$text().includes('PLAN_REJECTED') && $text().includes('E2E: violates tooling window')); $click('main button','Export CSV'); return 1;`);
  await sleep(1200);
  const files = fs.readdirSync(dl);
  const plan = files.find((f) => /^OPTIFACT_PLN-\d+_report\.csv$/.test(f));
  assert(plan, "plan CSV not downloaded: " + files.join(","));
  assert(files.includes("optifact_audit.csv"), "audit CSV not downloaded");
  const csv = fs.readFileSync(path.join(dl, plan), "utf8");
  assert(csv.includes("Electricity cost") && /synthetic/i.test(csv) && csv.split("\n").length > 30, "plan CSV content");
  assert(fs.readFileSync(path.join(dl, "optifact_audit.csv"), "utf8").includes("E2E: violates tooling window"), "audit CSV content");
});

// ── loading, error & storage-recovery states ───────────────────────────────
await test("Loading state: skeleton is shown while data is in flight", async () => {
  await setStore("optifact.settings", JSON.stringify({ v: 2, savedAt: new Date().toISOString(), data: { demoLatencyMs: 1800 } }));
  await go("/assets");
  await ev(`await $wait(()=>document.querySelector('[aria-busy=true]'), 1500); await $wait(()=>$text().includes('Industrial equipment'), 8000); if(document.querySelector('main [aria-busy=true]')) throw new Error('still busy'); return 1;`);
  await ev(fastDemo);
});
await test("Error state: injected failures show an error with Retry; recovery after turning it off", async () => {
  await go("/settings");
  await ev(`await $wait(()=>document.querySelector('#ws'));
    $click('button[role=switch][aria-label="Demo: fail requests"]'); await $sleep(50); $click('main button','Save changes'); await $wait(()=>!$text().includes('You have unsaved changes')); return 1;`);
  await go("/assets");
  await ev(`await $wait(()=>document.querySelector('[role=alert]')?.innerText.includes('Couldn’t load this view') && $t('[role=alert] button','Retry')); return 1;`);
  await go("/optimization");
  await ev(`await $wait(()=>$text().includes('Run optimization')); $click('main button','Run optimization'); await $wait(()=>$text().includes('Simulated failure in the Data Quality agent')); return 1;`);
  await go("/settings");
  await ev(`await $wait(()=>document.querySelector('#ws')); $click('button[role=switch][aria-label="Demo: fail requests"]'); await $sleep(50); $click('main button','Save changes'); await $wait(()=>!$text().includes('You have unsaved changes')); return 1;`);
  await go("/assets");
  await ev(`await $wait(()=>$text().includes('Industrial equipment')); return 1;`);
});
await test("Settings: validation, unsaved bar, save persists across reload", async () => {
  await go("/settings");
  await ev(`await $wait(()=>document.querySelector('#ws'));
    $type('#ws',''); await $wait(()=>$text().includes('Workspace name is required'));
    $type('#ws','E2E Plant'); await $wait(()=>$text().includes('You have unsaved changes'));
    $click('main button','Save changes'); await $wait(()=>!$text().includes('You have unsaved changes')); return 1;`);
  await go("/settings");
  await ev(`await $wait(()=>document.querySelector('#ws')?.value==='E2E Plant' && document.querySelector('header').innerText.includes('E2E Plant')); return 1;`);
});
await test("Corrupted demo store: app recovers with seed data and tells the user", async () => {
  await setStore("optifact.demo.store", "{corrupt");
  await go("/");
  await ev(`await $wait(()=>$text().includes('Energy performance') && $text().includes('original synthetic scenarios were restored'));
    const env=JSON.parse(localStorage.getItem('optifact.demo.store')); if(env.v!==1 || env.data.plans.length!==4) throw new Error('store not healed'); return 1;`);
});
await test("Outdated settings: legacy key is migrated to the versioned envelope", async () => {
  await ev(`localStorage.removeItem('optifact.settings'); localStorage.setItem('optifact.settings.v1', JSON.stringify({workspaceName:'Legacy Line', units:'kWh', demoLatencyMs:50})); return 1;`);
  await go("/settings");
  await ev(`await $wait(()=>document.querySelector('#ws')?.value==='Legacy Line'); const env=JSON.parse(localStorage.getItem('optifact.settings')); if(env.v!==3 || 'units' in env.data) throw new Error('not migrated'); return 1;`);
});
await test("Reset demo data (two-step confirm) restores the seeded scenarios", async () => {
  await go("/settings");
  await ev(`await $wait(()=>$t('main button','Reset demo data…')); $click('main button','Reset demo data…');
    await $wait(()=>$text().includes('Discard all demo runs and decisions?')); $click('[aria-label="Confirm demo data reset"] button','Reset demo data');
    await $wait(()=>$text().includes('Demo data restored')); return 1;`);
  await go("/approvals");
  await ev(`await $wait(()=>$on('Pending · 2')); return 1;`);
});

// ── responsive ─────────────────────────────────────────────────────────────
const PAGES = ["/", "/optimization", "/assets", "/analytics", "/reports", "/approvals", "/settings"];
async function overflowAt(width, height, mobile) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  const over = [];
  for (const p of PAGES) {
    await go(p);
    await ev(`await $wait(()=>!document.querySelector('main [aria-busy=true]') && document.querySelector('main h1')); await $sleep(300); return 1;`);
    const w = await ev(`return [document.documentElement.scrollWidth, innerWidth];`);
    if (w[0] > w[1] + 1) over.push(`${p}: ${w[0]}>${w[1]}`);
  }
  return over;
}
await test("Desktop 1440px: no horizontal overflow on any page", async () => {
  const o = await overflowAt(1440, 1000, false); assert(o.length === 0, o.join("; "));
});
await test("Tablet 820px: no horizontal overflow; drawer navigation available", async () => {
  const o = await overflowAt(820, 1180, false); assert(o.length === 0, o.join("; "));
  await go("/analytics"); await ev(`await $wait(()=>document.querySelector('main h1')); await $sleep(400); return 1;`); await shot("tablet-analytics");
});
await test("Mobile 390px: no overflow, bottom nav, menu drawer focus/Esc/navigate", async () => {
  const o = await overflowAt(390, 844, true); assert(o.length === 0, o.join("; "));
  await go("/");
  await ev(`await $wait(()=>$text().includes('Equipment status')); await $sleep(400); return 1;`);
  await shot("mobile-overview");
  await ev(`const nav=document.querySelector('nav[aria-label="Quick navigation"]'); await $wait(()=>nav.getBoundingClientRect().height>0);
    $click('nav[aria-label="Quick navigation"] a','Assets'); await $wait(()=>location.pathname==='/assets');
    const btn=document.querySelector('button[aria-label="Open menu"]'); btn.click();
    await $wait(()=>document.querySelector('[role=dialog][aria-label=Navigation]') && document.activeElement?.closest('[role=dialog]') && btn.getAttribute('aria-expanded')==='true');
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await $wait(()=>!document.querySelector('[role=dialog][aria-label=Navigation]') && document.activeElement===btn);
    btn.click(); await $wait(()=>document.querySelector('[role=dialog][aria-label=Navigation]'));
    $click('[role=dialog][aria-label=Navigation] nav a','Reports'); await $wait(()=>location.pathname==='/reports' && !document.querySelector('[role=dialog][aria-label=Navigation]'));
    return 1;`);
  await go("/approvals");
  await ev(`await $wait(()=>$text().includes('Your decision')); await $sleep(300); return 1;`);
  await shot("mobile-approvals");
});

const appErrors = errors.filter((e) => !/Simulated (network error|failure)/.test(e));
results.push([appErrors.length ? "FAIL" : "PASS", `No unexpected console errors (${appErrors.length})`, appErrors.slice(0, 5).join(" | ")]);
for (const r of results) console.log(r.filter(Boolean).join("  "));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.filter((r) => r[0] === "PASS").length} passed, ${failed} failed · artifacts: ${out}`);
ws.close(); cleanup();
process.exit(failed ? 1 : 0);
