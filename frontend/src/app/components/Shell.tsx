import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { BarChart3, ClipboardCheck, Cpu, Database, FileText, LayoutDashboard, Menu, Settings2, Sparkles, X } from "lucide-react";
import { data, type Reference, type Telemetry } from "../data/service";
import { BAND_LABEL, fmt } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { priceText, startClock, tariffAt } from "../lib/plant";
import { workspaceLabel } from "../lib/settingsStore";
import { useSettings, useToast } from "../lib/settings";
import { cx } from "./ui";
import { LanguageSwitcher, useT } from "../i18n/I18nProvider";
import { tr } from "../i18n/core";

let bootNoticeShown = false;
export const PLANS_CHANGED = "optifact:plans-changed";
export const notifyPlansChanged = () => window.dispatchEvent(new Event(PLANS_CHANGED));

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/data", label: "Factory data", icon: Database },
  { to: "/optimization", label: "Optimization", icon: Sparkles },
  { to: "/assets", label: "Assets", icon: Cpu },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/reports", label: "Reports", icon: FileText },
  { to: "/approvals", label: "Approvals", icon: ClipboardCheck, badge: true },
  { to: "/settings", label: "Settings", icon: Settings2 },
];

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="9" fill="#141714" />
      <rect x=".5" y=".5" width="31" height="31" rx="8.5" fill="none" stroke="#2e342e" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#c6f432" strokeWidth="2.4" strokeDasharray="40 14" strokeLinecap="round" transform="rotate(-50 16 16)" />
      <path d="M17.2 10.5l-4 6.2h3.4l-1.8 4.8 4.4-6.6h-3.5z" fill="#f2a93b" />
    </svg>
  );
}

function usePending() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => data.listPlans().then((p) => setN(p.filter((x) => x.status === "PENDING_APPROVAL").length)).catch(() => {});
    load();
    window.addEventListener(PLANS_CHANGED, load);
    return () => window.removeEventListener(PLANS_CHANGED, load);
  }, []);
  return n;
}

function NavItems({ pending, onNavigate }: { pending: number; onNavigate?: () => void }) {
  const t = useT();
  return (
    <nav className="space-y-0.5" aria-label={t("Primary")}>
      {NAV.map(({ to, label, icon: Icon, end, badge }) => (
        <NavLink key={to} to={to} end={end} onClick={onNavigate}
          className={({ isActive }) => cx(
            "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] transition-colors",
            isActive ? "bg-white/[.06] text-ink" : "text-muted hover:bg-white/[.03] hover:text-soft",
          )}>
          {({ isActive }) => (
            <>
              {isActive && <span className="absolute start-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-e-full bg-lime shadow-[0_0_12px_rgba(198,244,50,.7)]" />}
              <Icon className={cx("h-[17px] w-[17px] transition-colors", isActive ? "text-lime" : "text-faint group-hover:text-muted")} strokeWidth={1.8} />
              <span className="flex-1">{t(label)}</span>
              {badge && pending > 0 && <span className="num rounded-full bg-amber/15 px-1.5 text-[11px] font-semibold text-amber">{pending}</span>}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/** `plant`: undefined while loading, null when it could not be loaded — the tariff is then shown as unavailable. */
function PlantClock({ plant }: { plant: Reference | null | undefined }) {
  const tt = useT();
  const [t, setT] = useState<Telemetry | null>(null);
  useEffect(() => data.subscribeTelemetry(setT), []);
  if (!t) return null;
  const band = plant ? tariffAt(plant.tariff, t.hour, startClock(plant.site.horizonStart)) : null;
  const price = priceText(band);
  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <div className="hidden items-center gap-2 rounded-full border border-line bg-base/80 px-3 py-1.5 text-xs md:flex">
        <span className="h-1.5 w-1.5 rounded-full bg-lime animate-pulse-dot" />
        <span className="text-muted">{tt(data.source === "api" ? "Planned load" : "Simulated load")}</span>
        <span className="num font-mono text-ink" dir="ltr">{fmt(t.totalKw, 0)} kW</span>
      </div>
      {plant !== undefined && <div data-testid="tariff-now" className={cx("flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs",
        band?.band === "PEAK" ? "border-amber/30 bg-amber/10 text-amber" : "border-line bg-base/80 text-soft")}>
        <span className="hidden text-muted sm:inline">{tt("Tariff")}</span>
        <span className="font-medium">{band ? BAND_LABEL[band.band] : tt("Unavailable")}</span>
        {band && <span className="num font-mono sm:whitespace-nowrap" dir={price ? "ltr" : undefined}>{price ? `${price} JOD/kWh` : tt("price unavailable")}</span>}
      </div>}
    </div>
  );
}

export default function Shell() {
  const pending = usePending();
  const t = useT();
  const [open, setOpen] = useState(false);
  const { settings } = useSettings();
  const loc = useLocation();
  const reference = useAsync(() => data.reference());
  const plant = reference.data ?? (reference.error ? null : undefined);
  const reloadData = reference.reload;
  useEffect(() => { // another data set may have been selected
    window.addEventListener(PLANS_CHANGED, reloadData);
    return () => window.removeEventListener(PLANS_CHANGED, reloadData);
  }, [reloadData]);
  const userData = plant?.site.synthetic === false;
  // the shell outlives page changes, so give a failed load another chance on navigation
  const { error: plantError, reload: reloadPlant } = reference;
  useEffect(() => { if (plantError) reloadPlant(); }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  const workspace = workspaceLabel(settings, data.source, plant);
  const current = NAV.find((n) => (n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)));
  useEffect(() => {
    window.scrollTo({ top: 0 });
    document.title = `${t(current?.label ?? "Not found")} · OPTIFACT`;
  }, [loc.pathname, current, t]);

  // mobile drawer: Esc closes, focus moves in on open and back to the trigger on close
  const menuBtn = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    drawer.current?.querySelector<HTMLElement>("nav a")?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    const btn = menuBtn.current;
    return () => { window.removeEventListener("keydown", k); btn?.focus(); };
  }, [open]);

  // one-time notice when stored demo data or settings could not be restored
  const toast = useToast();
  const { loadStatus, persistent } = useSettings();
  useEffect(() => {
    if (bootNoticeShown) return; // StrictMode runs effects twice in development
    bootNoticeShown = true;
    const p = data.persistence();
    if (p && (p.status === "reset-corrupt" || p.status === "reset-version")) toast("info", tr("Saved demo data was unreadable or from an incompatible version, so the original synthetic scenarios were restored."));
    if (loadStatus === "reset-corrupt" || loadStatus === "reset-version") toast("info", tr("Saved settings could not be read; defaults are in use."));
    if (!persistent) toast("info", tr("Browser storage is unavailable — demo changes will not survive a reload."));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sidebar = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pb-6 pt-6">
        <Logo className="h-9 w-9" />
        <div>
          <div className="text-[15px] font-semibold tracking-[.22em] text-ink">OPTIFACT</div>
          <div className="text-[11px] text-faint">{t("Green industrial optimization")}</div>
        </div>
      </div>
      <div className="px-3"><NavItems pending={pending} onNavigate={onNavigate} /></div>
      <div className="mt-auto space-y-3 p-4">
        <LanguageSwitcher className="w-full justify-center" />
        <div className="rounded-xl border border-line bg-base/70 p-3">
          <div className="text-[11px] uppercase tracking-wider text-faint">{t("Workspace")}</div>
          <div className="mt-1 truncate text-sm text-ink" title={workspace}><bdi>{workspace}</bdi></div>
          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber/90">
            <span className="h-1.5 w-1.5 rounded-full bg-amber" />{t(data.source === "api" ? "Live API · FastAPI backend" : "Mock data source · synthetic plant")}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className={cx("flex min-h-screen", settings.compact && "text-[13px]")}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-lime focus:px-3 focus:py-2 focus:text-lime-ink">{t("Skip to content")}</a>
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 border-e border-line bg-base/60 lg:block">{sidebar()}</aside>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t("Navigation")}>
          <button className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpen(false)} aria-hidden="true" tabIndex={-1} />
          <aside ref={drawer} className="glass absolute inset-y-0 start-0 w-[264px] border-e border-line-strong animate-fade-up">
            <button className="absolute end-3 top-6 rounded-md p-1.5 text-muted hover:bg-hover" onClick={() => setOpen(false)} aria-label={t("Close menu")}><X className="h-4 w-4" /></button>
            {sidebar(() => setOpen(false))}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-40 flex h-14 items-center justify-between gap-3 border-b border-line px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button className="rounded-md p-1.5 text-soft hover:bg-hover lg:hidden" ref={menuBtn} onClick={() => setOpen(true)} aria-label={t("Open menu")} aria-expanded={open}><Menu className="h-5 w-5" /></button>
            <Logo className="h-7 w-7 shrink-0 lg:hidden" />
            <div className="hidden min-w-0 items-center gap-2 text-sm sm:flex">
              <bdi className="truncate text-faint">{workspace}</bdi>
              <span className="text-line-strong">/</span>
              <span className="truncate text-ink">{t(current?.label ?? "Not found")}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher className="hidden sm:inline-flex lg:hidden" />
            <span className="hidden rounded-full border border-dashed border-amber/40 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-amber sm:inline" title={t(userData ? "Inputs were provided by a user; results are simulations" : "All figures come from a fictional plant model")}>{t(userData ? "User data · simulated" : "Synthetic data")}</span>
            <PlantClock plant={plant} />
          </div>
        </header>
        <main id="main" className={cx("mx-auto w-full max-w-[1480px] flex-1 px-4 pb-8 pt-6 sm:px-6 lg:px-8 lg:pb-10", settings.compact ? "lg:pt-6" : "lg:pt-8")}>
          <Outlet />
        </main>
        <footer className="no-print border-t border-line px-6 pb-24 pt-4 text-center text-[11px] text-faint lg:pb-4">
          {t(userData ? "Results are calculated from user-provided data and are simulations — not measured savings." : "All figures are generated from a synthetic plant model and are simulations — not measured savings. Tariff is illustrative.")}
        </footer>
      </div>

      {/* mobile bottom bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 bg-base/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] flex justify-around border-t border-line px-1 py-1.5 lg:hidden" aria-label={t("Quick navigation")}>
        {NAV.filter((n) => !["/settings", "/reports", "/data"].includes(n.to)).map(({ to, label, icon: Icon, end, badge }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => cx("relative flex flex-1 flex-col items-center gap-0.5 rounded-md py-1 text-[10px]", isActive ? "text-lime" : "text-muted")}>
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} />{t(label)}
            {badge && pending > 0 && <span className="absolute end-[22%] top-0 h-1.5 w-1.5 rounded-full bg-amber" />}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
