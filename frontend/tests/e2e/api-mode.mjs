// Browser regression for the API build: serves dist/ with a fixture API whose plant data deliberately differs from the bundled demo
// dataset, then checks that every page shows the API's values (English and Arabic), that missing fields are reported as unavailable,
// and that a failing API never falls back to demo data. No backend or database is needed.
//   npm run build && npm run test:e2e:api
// Env: CHROME_PATH, E2E_DIST (build to test, default dist), E2E_OUT (screenshots and Chrome profile; default: OS temp).
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), repo = path.resolve(root, ".."), dist = path.resolve(root, process.env.E2E_DIST ?? "dist");
const out = process.env.E2E_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "optifact-e2e-api-"));
fs.mkdirSync(out, { recursive: true });
const chromePath = process.env.CHROME_PATH ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => fs.existsSync(p));
if (!chromePath) { console.error("No Chrome/Edge found — set CHROME_PATH"); process.exit(2); }
if (!fs.existsSync(path.join(dist, "index.html"))) { console.error("dist/ missing — run `npm run build` first"); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error(m); };

// ── fixture API ────────────────────────────────────────────────────────────
const trace = JSON.parse(fs.readFileSync(path.join(repo, "artifacts", "agent_demo_trace.json"), "utf8"));
const csv = (f) => { const [h, ...rows] = fs.readFileSync(path.join(repo, "datasets", "demo_factory", `${f}.csv`), "utf8").trim().split(/\r?\n/).map((l) => [...l.matchAll(/("([^"]*)"|[^,]*)(?:,|$)/g)].slice(0, -1).map((m) => m[2] ?? m[1])); return rows.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] === "" ? null : r[i] !== undefined && !Number.isNaN(Number(r[i])) ? Number(r[i]) : r[i]]))); };
const PRICE = { OFF_PEAK: 0.204, SHOULDER: 0.294, PEAK: 0.426 };
const dataset = {
  info: { ...JSON.parse(fs.readFileSync(path.join(repo, "datasets", "demo_factory", "factory.json"), "utf8")), name: "SENTINEL Plant", data_notice: "SENTINEL data notice.", tariff_notice: "SENTINEL tariff notice.", horizon_start: "2027-03-04T00:00:00" },
  machines: [...csv("machines").map((m) => ({ ...m, name: `SENTINEL ${m.name}`, technology: `SENTINEL ${m.technology}` })),
    { id: "ZX-9", name: "SENTINEL extra press", stage: "FORMING", technology: "SENTINEL extra", commissioning_year: 2025, nominal_kw: 10, standby_kw: 1, changeover_kw: 1, initial_product_id: null }],
  products: csv("products").map((p) => ({ ...p, name: `77 mm SENTINEL ${p.id}` })),
  routings: csv("routings"), orders: csv("orders"), materials: csv("materials"), downtimes: csv("downtimes"), deliveries: [], changeovers: [],
  // all day is peak except 02:00–03:00: wrong against the demo tariff at any time this test runs
  tariff: [{ band: "PEAK", start_hour: 0, end_hour: 2, price_jod_per_kwh: PRICE.PEAK }, { band: "SHOULDER", start_hour: 2, end_hour: 3, price_jod_per_kwh: PRICE.SHOULDER }, { band: "PEAK", start_hour: 3, end_hour: 24, price_jod_per_kwh: PRICE.PEAK }],
  derived: { horizon_slots: 288, tariff_by_hour: [], operations: [] },
};
const mission = { ...trace.mission, id: "MSN-1", name: "Balanced", dataset_id: "demo-plastics-plant", status: "AWAITING_APPROVAL", current_agent: null };
const plan = { ...trace.plan, id: "PLN-sentinel", mission_id: "MSN-1", kind: "OPTIMIZED", status: "PENDING_APPROVAL", solver: { ...trace.plan.solver, num_branches: 41885 } };
const baseline = { ...structuredClone(plan), id: "PLN-base", kind: "BASELINE", status: "REFERENCE" };
Object.assign(baseline.kpis, { makespan_hours: plan.kpis.makespan_hours - 9, electricity_cost_jod: plan.kpis.electricity_cost_jod * 1.2, total_kwh: plan.kpis.total_kwh * 1.1 });
const audit = [["APPROVAL_REQUESTED", "plan", "PLN-sentinel", { note: "Plan awaits explicit human decision before any execution" }], ["MISSION_FINISHED", "mission", "MSN-1", { status: "NO_SOLUTION" }],
  ["MISSION_STARTED", "mission", "MSN-1", { config: { name: "Balanced", weights: { cost: 10, energy: 9 }, scenario: { demand_multiplier: 1 }, time_limit_s: 30 } }]]
  .map(([event, entity_type, entity_id, details], i) => ({ id: 9 - i, ts: "2026-12-12T10:00:00", actor: "planner", event, entity_type, entity_id, details }));
let mode = "ok"; const writes = [];
function apiResponse(p) {
  if (mode === "down") return null;
  const ds = mode === "missing" ? { ...dataset, tariff: undefined, info: { ...dataset.info, name: undefined, data_notice: undefined, tariff_notice: undefined, horizon_start: undefined, currency: undefined } } : dataset;
  if (p === "/api/agents") return [{ name: "Optimization Agent", role: "Builds the baseline plan and solves the CP-SAT scheduling model." }];
  if (p === "/api/overview") return { latest_plan: { mission_id: "MSN-1", plan_id: plan.id, status: plan.status } };
  if (p === "/api/missions") return [mission];
  if (p === "/api/missions/MSN-1") return { ...mission, active_plan_id: plan.id, baseline_plan_id: baseline.id, plans: [baseline, plan].map(({ id, kind, status }) => ({ id, kind, status, version: 1, parent_id: null, validation_passed: true })) };
  if (p.startsWith("/api/plans/")) return { plan, baseline, decisions: [], execution: null };
  if (p.startsWith("/api/datasets/")) return ds;
  return p.startsWith("/api/audit") ? audit : undefined;
}
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff" };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p.startsWith("/api/")) {
    if (req.method !== "GET") writes.push(`${req.method} ${p}`);
    const body = apiResponse(p);
    res.writeHead(body ? 200 : 503, { "content-type": "application/json" }); res.end(JSON.stringify(body ?? { detail: "fixture API is down" })); return;
  }
  const f = path.join(dist, path.normalize(p)), file = f.startsWith(dist) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : path.join(dist, "index.html");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }); fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ── browser ────────────────────────────────────────────────────────────────
const DEBUG_PORT = 9334, chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${path.join(out, `profile-${Date.now()}`)}`, "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
let url; for (let i = 0; i < 80 && !url; i++) { try { url = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json()).find((x) => x.type === "page")?.webSocketDebuggerUrl; } catch { /* starting */ } await sleep(250); }
if (!url) { console.error("Chrome DevTools endpoint not reachable"); chrome.kill(); process.exit(2); }
const ws = new WebSocket(url); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(), errors = [];
ws.addEventListener("message", (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p?.rej(new Error(d.error.message)) : p?.res(d.result); }
  if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  if (d.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(d.params.type)) errors.push(d.params.args.map((a) => a.value ?? a.description).join(" "));
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text); return r.result.value; };
await send("Page.enable"); await send("Runtime.enable"); await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const HELP = `window.$wait=async(f,ms=10000)=>{const t=Date.now();while(Date.now()-t<ms){try{const v=f();if(v)return v}catch{}await new Promise(r=>setTimeout(r,60))}throw new Error('timeout '+String(f).slice(0,120))};
window.$click=(s,x)=>{const e=[...document.querySelectorAll(s)].find(e=>!x||e.textContent.includes(x));if(!e)throw new Error('missing '+s+' '+(x??''));e.click()};
window.$text=()=>document.body.innerText.replace(/[\\u2066-\\u2069]/g,'');
/* x position of the first character of 'needle' and of its last one, inside any single text container */
window.$span=(needle,sel='main *')=>{const strip=s=>s.replace(/[\\u2066-\\u2069]/g,'');const es=[...document.querySelectorAll(sel)].filter(e=>strip(e.textContent).includes(needle));const e=es[es.length-1];if(!e)throw new Error('no text '+needle);
 const chars=[];const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);while(w.nextNode()){const n=w.currentNode;for(let i=0;i<n.length;i++)if(!/[\\u2066-\\u2069]/.test(n.data[i]))chars.push([n,i])}
 const at=chars.map(([n,i])=>n.data[i]).join('').indexOf(needle);const x=([n,i])=>{const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);return r.getBoundingClientRect().left};return [x(chars[at]),x(chars[at+needle.length-1])]};`;
async function go(p, ready = "document.querySelector('main h1')&&!document.querySelector('main [aria-busy=true],main .skeleton')") {
  await send("Page.navigate", { url: BASE + p }); await sleep(200);
  await ev(`await new Promise(r=>document.readyState==='complete'?r():addEventListener('load',r));${HELP}await $wait(()=>${ready});await new Promise(r=>setTimeout(r,900));`);
}
const shot = async (n) => { const h = await ev("return document.documentElement.scrollHeight"); await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: Math.min(4200, Math.max(1000, h)), deviceScaleFactor: 1, mobile: false }); await sleep(900);
  fs.writeFileSync(path.join(out, `${n}.png`), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")); await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }); };
const results = [];
const test = async (name, fn) => { try { await fn(); results.push(["PASS", name]); } catch (e) { results.push(["FAIL", name, e.message]); await shot(`fail-${results.length}`).catch(() => {}); } };
const ltr = async (needle, sel) => { const [a, z] = await ev(`return $span(${JSON.stringify(needle)}${sel ? `,${JSON.stringify(sel)}` : ""})`); assert(a < z, `"${needle}" is rendered right to left (${a.toFixed(0)} → ${z.toFixed(0)})`); };
const PAGES = ["/", "/optimization", "/assets", "/analytics", "/approvals", "/reports", "/settings"];
const DEMO = /0\.(?:068|098|142)\b|Polymer Packaging Line|28 mm closure|Injection Molder 350t(?! )(?<!SENTINEL [^·]*)|خط تغليف البوليمرات|آلة حقن/;

await go("/");
for (const lang of ["en", "ar"]) {
  const T = (en, ar) => (lang === "ar" ? ar : en);
  await ev(`localStorage.setItem('optifact.lang','${lang}')`);
  await test(`${lang}: every page shows the API's plant name and tariff, and no demo value`, async () => {
    for (const p of PAGES) {
      await go(p); const t = await ev("return $text()"), head = await ev("return document.querySelector('header').innerText");
      assert(head.includes("0.426") || head.includes("0.294"), `${p}: header tariff ${head}`); assert(head.includes("SENTINEL Plant"), `${p}: plant name`);
      // the workspace-name field on Settings holds the stored preference in an input, which innerText does not include
      assert(!DEMO.test(t), `${p}: demo value on screen: ${t.match(DEMO)?.[0]}`); await shot(`${lang}-${p.slice(1) || "overview"}`);
      const dir = await ev("return [document.documentElement.dir,document.documentElement.scrollWidth<=innerWidth]"); assert(dir[0] === T("ltr", "rtl") && dir[1], `${p}: ${dir}`);
    }
  });
  await test(`${lang}: Overview tariff bar, next change and equipment come from the API`, async () => {
    await go("/");
    const bar = await ev("return [...document.querySelectorAll('[data-testid=tariff-bar] > div')].map(e=>e.title.replace(/[\\u2066-\\u2069]/g,''))");
    assert(bar.length === 3 && /0:00–2:00 · 0\.426/.test(bar[0]) && /2:00–3:00 · 0\.294/.test(bar[1]), JSON.stringify(bar));
    const t = await ev("return document.querySelector('main').innerText"); assert(t.includes("ZX-9") && t.includes("SENTINEL extra press"), "extra machine");
    const h = 24 + new Date().getHours(), on = plan.schedule.operations.find((o) => o.start / 4 <= h && h < o.end / 4);
    if (on) assert(t.includes(`77 mm SENTINEL ${on.product_id}`), `running product ${on.product_id}`);
    if (on && lang === "ar") await ltr(`77 mm SENTINEL ${on.product_id}`);
  });
  await test(`${lang}: schedule uses the API's machines, calendar and plan bands; Modify lists API technologies`, async () => {
    await go("/approvals"); await ev(`$click('[role=group] button','${T("Schedule", "الجدول")}'); await $wait(()=>document.querySelectorAll('main button[aria-label*="IM-"]').length>5)`);
    const t = await ev("return document.querySelector('main').innerText"); assert(t.includes("ZX-9"), "ZX-9 row"); assert(t.includes(T("Thu 00:00", "الخميس 00:00")), "calendar starts on the API's Thursday"); assert(!t.includes(T("Mon 00:00", "الاثنين 00:00")), "demo calendar");
    await shot(`${lang}-schedule`);
    await ev(`$click('main button','${T("Modify", "تعديل")}'); await $wait(()=>/SENTINEL/.test(document.querySelector('#mm')?.innerText))`);
    await ev("$click('main button','" + T("Cancel", "إلغاء") + "')");
  });
  await test(`${lang}: Reports show the API's site name and notices`, async () => {
    await go("/reports"); const t = await ev("return $text()"); for (const s of ["SENTINEL data notice.", "SENTINEL tariff notice."]) assert(t.includes(s), s);
    assert(/SENTINEL PLANT/i.test(await ev("return document.querySelector('article').innerText")), "site name");
  });
  await test(`${lang}: figures, signs, ranges and trade-off arrows read in the right order`, async () => {
    await go("/approvals"); const b = baseline.kpis.makespan_hours.toFixed(1), o = plan.kpis.makespan_hours.toFixed(1);
    await ltr(`${b} → ${o} h`); const tag = await ev("return document.querySelector('li[data-key=makespanH] [data-change]')?.outerHTML"); assert(/worsened/.test(tag) && tag.includes("▲") && tag.includes(T("Worse", "أسوأ")), tag);
    await ltr("−9.1%", "main td *"); // 1 / 1.1 − 1
    await go("/analytics"); await ltr("4.3 / 7.6IM-02"); assert((await ev("return $text()")).includes(T("72 h", "72 ساعة")), "range label");
    const tick = await ev("const t=[...document.querySelectorAll('.recharts-xAxis .recharts-cartesian-axis-tick text')].map(e=>e.getBoundingClientRect()),s=document.querySelector('.recharts-surface').getBoundingClientRect();return [t[0].left-s.left,t[0].left,t[1].left]");
    assert(tick[0] >= 0, `first time label is clipped by ${-tick[0]}px`); assert(tick[1] < tick[2], "time axis is reversed");
    await go("/optimization"); const bg = await ev("return document.querySelector('main input[type=range]').style.background"); assert(bg.includes(T("to right", "to left")), bg);
  });
  await test(`${lang}: solver line keeps its order; the mobile header keeps its logo`, async () => {
    await go("/optimization"); await ev("$click('main table button'); await $wait(()=>/CP-SAT ·/.test($text()))"); const s = plan.solver;
    await ltr(`${s.wall_time_s.toFixed(1)} s`, "main p, main p *"); const [a] = await ev(`return $span('${s.wall_time_s.toFixed(1)} s','main p')`), [b] = await ev(`return $span('${s.num_branches.toLocaleString("en-US")}','main p')`);
    assert(lang === "ar" ? b < a : a < b, "solve time and branches are swapped");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await go("/");
    const r = await ev("const l=document.querySelector('header svg[viewBox=\"0 0 32 32\"]').getBoundingClientRect();return [l.width,document.documentElement.scrollWidth<=innerWidth]");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }); assert(r[0] >= 27 && r[1], `logo ${r}`);
  });
  await test(`${lang}: audit trail is readable text with separated columns and aligned headers`, async () => {
    await go("/reports"); await ev(`$click('[role=group] button','${T("Audit trail", "سجل التدقيق")}'); await $wait(()=>document.querySelector('main tbody tr'))`);
    const t = await ev("return document.querySelector('main table').innerText"); assert(!/[{}]|":/.test(t), "raw JSON"); assert(t.includes("APPROVAL_REQUESTED") && t.includes(T("Approval requested", "طُلبت الموافقة")) && t.includes("weights: cost 10, energy 9"), t);
    await ltr("name: Balanced · weights: cost 10"); await shot(`${lang}-audit`);
    const gaps = await ev(`const w=e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect()};const rtl=document.documentElement.dir==='rtl';
      const head=[...document.querySelectorAll('main th')].map(w);return [...document.querySelectorAll('main tbody tr')].flatMap(tr=>{const c=[...tr.cells].map(w);return [...c.slice(1).map((x,i)=>rtl?c[i].left-x.right:x.left-c[i].right),...c.map((x,i)=>Math.abs(rtl?x.right-head[i].right:x.left-head[i].left)>1.5?-100:100)]})`);
    assert(Math.min(...gaps) >= 8, `columns touch or headers are misaligned: ${gaps.map((g) => g.toFixed(0))}`);
  });
}
await ev("localStorage.setItem('optifact.lang','en')");
await test("missing API fields are reported as unavailable, never filled with demo values", async () => {
  mode = "missing";
  for (const p of PAGES) { await go(p); const t = await ev("return $text()"); assert(!DEMO.test(t), `${p}: ${t.match(DEMO)?.[0]}`); assert(/Tariff\s*Unavailable/.test(await ev("return document.querySelector('header').innerText")), `${p}: header`); }
  await go("/"); let t = await ev("return $text()"); assert(t.includes("Plant name unavailable") && /day 2 \d/i.test(t), "overview"); await shot("missing-overview");
  await go("/reports"); t = await ev("return $text()"); assert(/plant name unavailable/i.test(t) && t.includes("Plant notice unavailable.") && t.includes("Tariff notice unavailable."), "reports");
});
const before = errors.length;
await test("a failing API shows errors, not demo data", async () => {
  mode = "down";
  for (const p of PAGES) { await go(p, "document.querySelector('main h1,main [role=alert]')"); await sleep(400); const t = await ev("return $text()"); assert(!DEMO.test(t) && !/PLN-|\d,\d{3} kWh/.test(t), `${p}: ${t.match(DEMO)?.[0] ?? "figures"}`); if (p !== "/settings") assert(await ev("return !!document.querySelector('[role=alert]')"), `${p}: no error shown`); }
});
const unexpected = errors.slice(0, before);
results.push([unexpected.length ? "FAIL" : "PASS", `No console errors or warnings (${unexpected.length})`, unexpected.slice(0, 3).join(" | ")], [writes.length ? "FAIL" : "PASS", `The test changed nothing (${writes.length} write requests)`, writes.join()]);
for (const r of results) console.log(r.filter(Boolean).join("  "));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed · artifacts: ${out}`);
try { await Promise.race([send("Browser.close"), sleep(2000)]); } catch { /* closing */ }
chrome.kill(); server.close(); process.exit(failed ? 1 : 0);
