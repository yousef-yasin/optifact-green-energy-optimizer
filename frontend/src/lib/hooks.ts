import { useEffect, useState } from "react";
import { api, type Dataset, type MissionDetail, type PlanDetail } from "./api";
import { useMission } from "./mission";

let datasetCache: Dataset | null = null;

export function useDataset() {
  const [ds, setDs] = useState<Dataset | null>(datasetCache);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (datasetCache) return;
    api.dataset().then((d) => { datasetCache = d; setDs(d); }).catch((e) => setError((e as Error).message));
  }, []);
  return { dataset: ds, error };
}

/** Selected mission + its active plan (refreshes while the mission is running). */
export function useActivePlan(version = 0) {
  const { missionId } = useMission();
  const [mission, setMission] = useState<MissionDetail | null>(null);
  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!missionId) { setMission(null); setDetail(null); return; }
    let alive = true;
    (async () => {
      try {
        const m = await api.mission(missionId);
        if (!alive) return;
        setMission(m);
        const pid = m.active_plan_id;
        setDetail(pid ? await api.plan(pid) : null);
        setError(null);
      } catch (e) { if (alive) setError((e as Error).message); }
    })();
    return () => { alive = false; };
  }, [missionId, tick, version]);

  useEffect(() => {
    if (mission?.status !== "RUNNING" && mission?.status !== "CREATED") return;
    const t = setTimeout(() => setTick((x) => x + 1), 1500);
    return () => clearTimeout(t);
  }, [mission, tick]);

  return { missionId, mission, detail, error, reload: () => setTick((x) => x + 1) };
}
