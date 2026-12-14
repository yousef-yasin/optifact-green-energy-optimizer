/**
 * Client-side DEMO scheduler. It produces a FIFO "baseline" and a weighted,
 * tariff-aware "optimized" schedule from the synthetic dataset so every screen
 * has coherent, explorable numbers. The production system uses OR-Tools CP-SAT
 * on the backend; this heuristic only exists for the mock data source.
 */
import type { Changeover, HourPoint, Kpis, Routing, ScenarioConfig, Schedule, ScheduledOp, ValidationCheck, Weights } from "../types";
import { DOWNTIMES, MACHINES, MATERIALS, ORDERS, PRODUCTS, ROUTINGS, SITE, bandAt, productById } from "./dataset";

const H = SITE.horizonHours;
const LAG = 0.5;
const ceilSlot = (t: number) => Math.ceil(t * 4 - 1e-9) / 4;

interface Lot { orderId: string; productId: string; qty: number; release: number; due: number; idx: number }

function lotsFor(cfg: ScenarioConfig): Lot[] {
  const lots: Lot[] = [];
  for (const o of ORDERS) {
    const qty = Math.round(o.qty * cfg.demandMultiplier);
    const best = Math.max(...ROUTINGS.filter((r) => r.productId === o.productId && r.machineId !== "PK-01" && r.machineId !== "PK-02").map((r) => r.rate));
    const n = Math.max(1, Math.ceil(qty / (best * 4)));
    const due = Math.min(H, Math.max(o.release + 6, o.due + cfg.deadlineShiftH));
    for (let i = 0; i < n; i++) {
      lots.push({ orderId: o.id, productId: o.productId, qty: Math.round(qty / n), release: o.release, due, idx: i });
    }
  }
  return lots;
}

function changeoverFor(from: string | null, to: string) {
  if (!from || from === to) return { min: 0, purge: 0 };
  const same = productById(from)?.family === productById(to)?.family;
  return same ? { min: 30, purge: 6 } : { min: 100, purge: 18 };
}

/** Earliest slot ≥ t with no downtime and no already-booked interval on the machine. */
function earliestFit(machineId: string, t: number, dur: number, busy: { start: number; end: number }[] = []) {
  let s = ceilSlot(t);
  for (let guard = 0; guard < 200; guard++) {
    const hit = DOWNTIMES.find((d) => d.machineId === machineId && s < d.end && s + dur > d.start)
      ?? busy.find((b) => s < b.end - 1e-9 && s + dur > b.start + 1e-9);
    if (!hit) return s;
    s = ceilSlot(hit.end);
  }
  return s;
}

/** ∫ price dt over [s,e) and the hours of it that fall in PEAK. */
function tariffIntegral(s: number, e: number) {
  let cost = 0, peak = 0, t = s;
  while (t < e - 1e-9) {
    const next = Math.min(e, Math.floor(t) + 1);
    const b = bandAt(Math.floor(t));
    cost += (next - t) * b.price;
    if (b.band === "PEAK") peak += next - t;
    t = next;
  }
  return { cost, peak };
}

function nextOffPeakStart(t: number) {
  // first hour ≥ t that is not PEAK
  let h = t;
  while (bandAt(Math.floor(h)).band === "PEAK") h = Math.floor(h) + 1;
  return h;
}

function normWeights(w: Weights): Weights {
  const s = w.cost + w.energy + w.waste + w.peak || 1;
  return { cost: w.cost / s, energy: w.energy / s, waste: w.waste / s, peak: w.peak / s };
}

export function buildSchedule(cfg: ScenarioConfig, mode: "baseline" | "optimized"): Schedule {
  const w = normWeights(cfg.weights);
  const state = new Map(MACHINES.map((m) => [m.id, { free: 0, last: m.initialProduct as string | null, busy: [] as { start: number; end: number }[] }]));
  const ops: ScheduledOp[] = [];
  const cos: Changeover[] = [];
  let lots = lotsFor(cfg);
  if (mode === "baseline") lots.sort((a, b) => a.release - b.release || a.orderId.localeCompare(b.orderId) || a.idx - b.idx);
  else {
    const fam = (p: string) => productById(p)?.family ?? p;
    lots.sort((a, b) => Math.floor(a.due / 16) - Math.floor(b.due / 16) || fam(a.productId).localeCompare(fam(b.productId)) || a.due - b.due || a.idx - b.idx);
  }

  const place = (lot: Lot, routes: Routing[], earliest: number, forming: boolean) => {
    let best: { r: Routing; s: number; dur: number; co: ReturnType<typeof changeoverFor>; score: number } | null = null;
    for (const r of routes) {
      const st = state.get(r.machineId)!;
      const co = forming ? changeoverFor(st.last, lot.productId) : { min: 0, purge: 0 };
      const dur = ceilSlot(lot.qty / r.rate);
      // forming is sequence-dependent (changeovers) → append; finishing may fill earlier gaps
      const ready = forming ? Math.max(earliest, st.free + co.min / 60) : earliest;
      const fit = (t: number) => earliestFit(r.machineId, t, dur, forming ? [] : st.busy);
      const cands = [fit(ready)];
      if (mode === "optimized") {
        const alt = fit(nextOffPeakStart(ready));
        if (alt !== cands[0]) cands.push(alt);
      }
      for (const s of cands) {
        const e = s + dur;
        let score: number;
        if (mode === "baseline") score = s + r.machineId.charCodeAt(3) * 1e-3; // first free machine, list order on ties
        else {
          const ti = tariffIntegral(s, e);
          const kwh = dur * r.runKw;
          const late = Math.max(0, e + (forming ? 1.5 : 0) - lot.due);
          score = w.cost * ti.cost * r.runKw * 12 + w.energy * kwh + w.waste * (co.purge * 9 + dur * r.rate * r.scrap * 0.12)
            + w.peak * ti.peak * r.runKw * 2.2 + late * 4000 + Math.max(0, e - H) * 5000 + s * 0.4;
        }
        if (!best || score < best.score) best = { r, s, dur, co, score };
      }
    }
    const b = best!;
    const st = state.get(b.r.machineId)!;
    if (b.co.min > 0) {
      const coStart = Math.max(st.free, b.s - b.co.min / 60);
      const m = MACHINES.find((x) => x.id === b.r.machineId)!;
      cos.push({ machineId: m.id, from: st.last!, to: lot.productId, start: coStart, end: coStart + b.co.min / 60, purgeKg: b.co.purge, kwh: (b.co.min / 60) * m.changeoverKw });
    }
    const prod = productById(lot.productId)!;
    const op: ScheduledOp = {
      opId: `${lot.orderId}-${lot.idx + 1}-${forming ? "F" : "P"}`, orderId: lot.orderId, productId: lot.productId,
      machineId: b.r.machineId, stage: forming ? "FORMING" : "FINISHING", start: b.s, end: b.s + b.dur, qty: lot.qty,
      kwh: b.dur * b.r.runKw, scrapKg: forming ? (lot.qty * prod.massG * b.r.scrap) / 1000 : 0,
    };
    ops.push(op);
    st.busy.push({ start: op.start, end: op.end });
    if (forming) { st.free = op.end; st.last = lot.productId; } else st.free = Math.max(st.free, op.end);
    return op;
  };

  for (const lot of lots) {
    const formRoutes = ROUTINGS.filter((r) => r.productId === lot.productId && !r.machineId.startsWith("PK"));
    const f = place(lot, formRoutes, lot.release, true);
    const packRoutes = ROUTINGS.filter((r) => r.productId === lot.productId && r.machineId.startsWith("PK"));
    place(lot, packRoutes, f.end + LAG, false);
  }
  return summarize(ops, cos, cfg);
}

export function summarize(ops: ScheduledOp[], cos: Changeover[], cfg: ScenarioConfig): Schedule {
  const hourly: HourPoint[] = [];
  const machineKwh: Record<string, number> = {};
  const busy: Record<string, number> = {};
  for (const m of MACHINES) { machineKwh[m.id] = 0; busy[m.id] = 0; }
  for (let h = 0; h < H; h++) {
    const b = bandAt(h);
    const byMachine: Record<string, number> = {};
    for (const m of MACHINES) {
      let kwh = 0, occ = 0;
      for (const o of ops) if (o.machineId === m.id) {
        const ov = Math.max(0, Math.min(o.end, h + 1) - Math.max(o.start, h));
        if (ov) { const r = ROUTINGS.find((x) => x.productId === o.productId && x.machineId === m.id)!; kwh += ov * r.runKw; occ += ov; }
      }
      for (const c of cos) if (c.machineId === m.id) {
        const ov = Math.max(0, Math.min(c.end, h + 1) - Math.max(c.start, h));
        kwh += ov * m.changeoverKw; occ += ov;
      }
      const down = DOWNTIMES.some((d) => d.machineId === m.id && h >= d.start && h < d.end);
      if (!down) kwh += Math.max(0, 1 - occ) * m.standbyKw;
      byMachine[m.id] = Math.round(kwh * 10) / 10;
      machineKwh[m.id] += kwh;
      busy[m.id] += occ;
    }
    const kw = Object.values(byMachine).reduce((a, x) => a + x, 0);
    hourly.push({ hour: h, band: b.band, price: b.price, kw: Math.round(kw * 10) / 10, byMachine });
  }
  const totalKwh = hourly.reduce((a, p) => a + p.kw, 0);
  const costJod = hourly.reduce((a, p) => a + p.kw * p.price, 0);
  const peakKwh = hourly.filter((p) => p.band === "PEAK").reduce((a, p) => a + p.kw, 0);
  const scrapKg = ops.reduce((a, o) => a + o.scrapKg, 0);
  const purgeKg = cos.reduce((a, c) => a + c.purgeKg, 0);
  const goodOutputKg = ops.filter((o) => o.stage === "FORMING").reduce((a, o) => a + (o.qty * productById(o.productId)!.massG) / 1000, 0);
  const finishByOrder = new Map<string, number>();
  for (const o of ops) finishByOrder.set(o.orderId, Math.max(finishByOrder.get(o.orderId) ?? 0, o.end));
  const lateOrders = ORDERS.filter((o) => (finishByOrder.get(o.id) ?? 0) > Math.min(H, Math.max(o.release + 6, o.due + cfg.deadlineShiftH)) + 1e-6).map((o) => o.id);
  const kpis: Kpis = {
    totalKwh, costJod, peakKwh, peakSharePct: (peakKwh / totalKwh) * 100, maxDemandKw: Math.max(...hourly.map((p) => p.kw)), demandWindowMin: 60,
    wasteKg: scrapKg + purgeKg, scrapKg, purgeKg, changeovers: cos.length,
    ordersOnTime: ORDERS.length - lateOrders.length, ordersTotal: ORDERS.length,
    makespanH: Math.max(...ops.map((o) => o.end)), intensityKwhPerKg: totalKwh / goodOutputKg, goodOutputKg,
    machineKwh, machineUtilPct: Object.fromEntries(MACHINES.map((m) => [m.id, (busy[m.id] / H) * 100])),
  };
  return { ops, changeovers: cos, hourly, kpis, lateOrders };
}

export function validate(s: Schedule, cfg: ScenarioConfig): ValidationCheck[] {
  const byM = new Map<string, ScheduledOp[]>();
  for (const o of s.ops) byM.set(o.machineId, [...(byM.get(o.machineId) ?? []), o]);
  let overlaps = 0;
  for (const list of byM.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) if (list[i].start < list[i - 1].end - 1e-6) overlaps++;
  }
  const dtViol = s.ops.filter((o) => DOWNTIMES.some((d) => d.machineId === o.machineId && o.start < d.end && o.end > d.start)).length;
  const relViol = s.ops.filter((o) => o.start < (ORDERS.find((x) => x.id === o.orderId)?.release ?? 0)).length;
  const routeViol = s.ops.filter((o) => !ROUTINGS.some((r) => r.productId === o.productId && r.machineId === o.machineId)).length;
  const horizon = s.ops.filter((o) => o.end > H).length;
  const resinNeed: Record<string, number> = {};
  for (const o of s.ops) if (o.stage === "FORMING") {
    const p = PRODUCTS.find((x) => x.id === o.productId)!;
    resinNeed[p.resin] = (resinNeed[p.resin] ?? 0) + (o.qty * p.massG) / 1000 + o.scrapKg;
  }
  const deliveries: Record<string, number> = { "PP-H": 1400, HDPE: 1200 };
  const short = Object.entries(resinNeed).filter(([id, kg]) => kg > (MATERIALS.find((m) => m.id === id)?.stockKg ?? 0) + (deliveries[id] ?? 0));
  return [
    { id: "no_overlap", name: "No machine double-booking", passed: overlaps === 0, checked: s.ops.length },
    { id: "downtime", name: "Maintenance & staffing windows respected", passed: dtViol === 0, checked: s.ops.length },
    { id: "release", name: "Order release times respected", passed: relViol === 0, checked: s.ops.length },
    { id: "routing", name: "Machine–product eligibility", passed: routeViol === 0, checked: s.ops.length },
    { id: "horizon", name: "Fits within 72 h horizon", passed: horizon === 0, checked: s.ops.length },
    { id: "due", name: "Due dates met", passed: s.lateOrders.length === 0, checked: ORDERS.length, note: s.lateOrders.length ? `Late: ${s.lateOrders.join(", ")}` : undefined },
    {
      id: "materials", name: "Resin availability", passed: !cfg.enforceMaterials || short.length === 0, checked: Object.keys(resinNeed).length,
      note: !cfg.enforceMaterials ? "Not enforced in this scenario" : short.length ? `Short: ${short.map(([k]) => k).join(", ")}` : undefined,
    },
  ];
}

export function explain(base: Schedule, opt: Schedule): string[] {
  const b = base.kpis, o = opt.kpis;
  const pct = (x: number, y: number) => ((y - x) / x) * 100;
  const out = [
    `Electricity cost moves from ${b.costJod.toFixed(0)} to ${o.costJod.toFixed(0)} JOD (${pct(b.costJod, o.costJod).toFixed(1)}%), mainly by shifting forming runs out of the 17:00–21:00 peak window.`,
    `Peak-band share of consumption falls from ${b.peakSharePct.toFixed(1)}% to ${o.peakSharePct.toFixed(1)}%; maximum hourly demand ${o.maxDemandKw <= b.maxDemandKw ? "drops" : "rises"} to ${o.maxDemandKw.toFixed(0)} kW.`,
    `More volume runs on the servo-electric IM-02 (${(o.machineKwh["IM-02"] ?? 0).toFixed(0)} kWh vs ${(b.machineKwh["IM-02"] ?? 0).toFixed(0)} kWh), which draws ~40% less power than the legacy hydraulic IM-01 per part.`,
    `Changeovers ${o.changeovers <= b.changeovers ? "reduce" : "increase"} from ${b.changeovers} to ${o.changeovers} by grouping same-mold families, cutting purge material to ${o.purgeKg.toFixed(0)} kg.`,
  ];
  if (opt.lateOrders.length) out.push(`Trade-off: ${opt.lateOrders.length} order(s) finish after their due date (${opt.lateOrders.join(", ")}). Review before approving.`);
  else out.push(`All ${o.ordersTotal} orders remain on time.`);
  return out;
}
