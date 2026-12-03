import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Mission } from "./api";

interface Ctx {
  missions: Mission[];
  missionId: string | null;
  setMissionId: (id: string) => void;
  refresh: () => Promise<void>;
  reviewer: string;
  setReviewer: (n: string) => void;
}

const MissionCtx = createContext<Ctx | null>(null);

export function MissionProvider({ children }: { children: ReactNode }) {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [missionId, setId] = useState<string | null>(() => localStorage.getItem("optifact.mission"));
  const [reviewer, setRev] = useState<string>(() => localStorage.getItem("optifact.reviewer") ?? "");
  const idRef = useRef(missionId);
  idRef.current = missionId;

  const refresh = useCallback(async () => {
    try {
      const ms = await api.missions();
      setMissions(ms);
      if (ms.length && (!idRef.current || !ms.some((m) => m.id === idRef.current))) setId(ms[0].id);
    } catch { /* backend not reachable yet; the shell shows the status */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!missions.some((m) => m.status === "RUNNING")) return;
    const t = setInterval(() => void refresh(), 2000);
    return () => clearInterval(t);
  }, [missions, refresh]);

  const setMissionId = (id: string) => { localStorage.setItem("optifact.mission", id); setId(id); };
  const setReviewer = (n: string) => { localStorage.setItem("optifact.reviewer", n); setRev(n); };
  return <MissionCtx.Provider value={{ missions, missionId, setMissionId, refresh, reviewer, setReviewer }}>{children}</MissionCtx.Provider>;
}

export function useMission() {
  const c = useContext(MissionCtx);
  if (!c) throw new Error("MissionProvider missing");
  return c;
}

export function usePoll<T>(fn: (() => Promise<T>) | null, deps: unknown[], intervalMs: number | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!fn) { setData(null); return; }
    setLoading(true);
    try { setData(await fn()); setError(null); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!intervalMs) return;
    const t = setInterval(() => void reload(), intervalMs);
    return () => clearInterval(t);
  }, [reload, intervalMs]);
  return { data, error, loading, reload };
}
