import { useCallback, useEffect, useRef, useState } from "react";
import { isNoDataError } from "../data/api/apiService";

/** `empty` is true when the error means "nothing to show yet" (NoDataError), not a failure. */
export interface AsyncState<T> { data: T | null; error: string | null; empty: boolean; loading: boolean; reload: () => void }

/** Runs an async loader, exposing loading / error / data and a reload trigger. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setEmpty(false);
    fnRef.current()
      .then((d) => { if (alive) setData(d); })
      .catch((e: unknown) => { if (alive) { setEmpty(isNoDataError(e)); setError(e instanceof Error ? e.message : String(e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, empty, loading, reload };
}

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}
