import { NavLink, Outlet } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  Activity, BadgeCheck, Bot, CalendarRange, Factory, FileDown, Gauge, Leaf, Network,
} from "lucide-react";
import { api, type LlmStatus } from "../lib/api";
import { useMission } from "../lib/mission";
import { StatusBadge } from "./ui";

const NAV = [
  { to: "/", label: "Factory Overview", icon: Factory, end: true },
  { to: "/model", label: "Factory Digital Model", icon: Network },
  { to: "/mission", label: "Green Optimization Mission", icon: Leaf },
  { to: "/agents", label: "AI Agent Control Center", icon: Bot },
  { to: "/results", label: "Optimization Results", icon: CalendarRange },
  { to: "/approval", label: "Human Approval Center", icon: BadgeCheck },
  { to: "/execution", label: "Execution & Green Impact", icon: Gauge },
  { to: "/reports", label: "Reports & Audit", icon: FileDown },
];

export default function Layout() {
  const { missions, missionId, setMissionId } = useMission();
  const [health, setHealth] = useState<{ ok: boolean; ortools?: string; llm?: LlmStatus }>({ ok: false });
  useEffect(() => {
    const load = () => api.health().then((h) => setHealth({ ok: true, ortools: h.ortools, llm: h.llm })).catch(() => setHealth({ ok: false }));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  const current = missions.find((m) => m.id === missionId);

  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-forest-950 text-forest-100 lg:flex">
        <div className="flex items-center gap-2.5 px-5 pb-5 pt-6">
          <img src="/favicon.svg" className="h-8 w-8" alt="" />
          <div>
            <div className="text-[15px] font-bold tracking-[.18em] text-white">OPTIFACT</div>
            <div className="text-[10px] text-forest-300/80">Green Industrial Decision Engine</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}
              className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition ${isActive ? "bg-forest-800 font-medium text-white shadow-inner" : "text-forest-100/75 hover:bg-forest-900 hover:text-white"}`}>
              {({ isActive }) => (<><Icon size={16} className={isActive ? "text-energy-400" : ""} />{label}</>)}
            </NavLink>
          ))}
        </nav>
        <div className="m-3 space-y-1.5 rounded-lg bg-forest-900/70 p-3 text-[11px]">
          <div className="flex items-center justify-between"><span className="text-forest-300">API</span>
            <span className={health.ok ? "text-forest-300" : "text-energy-400"}>{health.ok ? "online" : "offline"}</span></div>
          <div className="flex items-center justify-between"><span className="text-forest-300">Solver</span>
            <span className="text-white/80">CP-SAT {health.ortools ?? "–"}</span></div>
          <div className="flex items-center justify-between gap-2"><span className="text-forest-300">LLM</span>
            <span className="truncate text-right text-white/80" title={health.llm?.detail}>
              {health.llm?.available ? health.llm.model : "offline fallback"}</span></div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-line bg-white/85 px-6 py-3 backdrop-blur">
          <div className="flex items-center gap-2 lg:hidden">
            <img src="/favicon.svg" className="h-6 w-6" alt="" /><b className="tracking-widest text-forest-900">OPTIFACT</b>
          </div>
          <span className="rounded-md bg-energy-50 px-2 py-1 text-[11px] font-semibold text-energy-600 ring-1 ring-energy-100">
            SYNTHETIC DATA · simulated results
          </span>
          <div className="ml-auto flex items-center gap-2 text-sm">
            <Activity size={15} className="text-muted" />
            <span className="text-muted">Mission</span>
            <select className="max-w-[340px] rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-forest-300"
              value={missionId ?? ""} onChange={(e) => setMissionId(e.target.value)}>
              {!missions.length && <option value="">No missions yet</option>}
              {missions.map((m) => <option key={m.id} value={m.id}>{m.id} · {m.name} · {m.status}</option>)}
            </select>
            {current && <StatusBadge status={current.status} />}
          </div>
          <nav className="flex w-full gap-1 overflow-x-auto lg:hidden">
            {NAV.map(({ to, label, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `whitespace-nowrap rounded-md px-2.5 py-1 text-xs ${isActive ? "bg-forest-900 text-white" : "text-muted"}`}>{label}</NavLink>
            ))}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-6 py-7"><Outlet /></main>
        <footer className="border-t border-line px-6 py-3 text-[11px] text-muted">
          OPTIFACT prototype · all factory data is synthetic and all results are simulations, not measured savings · electricity cost and kWh are reported separately
        </footer>
      </div>
    </div>
  );
}
