'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAmountsHidden } from './amounts';
import { get } from './api';

/** Loads data from the API and gives the page its loading, error and reload states. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  useAmountsHidden(); // every screen that shows money loads it here, so it draws again when amounts are hidden or shown
  // The loaded data.
  const [data, setData] = useState<T | null>(null);
  // Any error.
  const [error, setError] = useState<string | null>(null);
  // Whether loading.
  const [loading, setLoading] = useState<boolean>(!!path);
  // Bumped to reload.
  const [tick, setTick] = useState(0);
  // Cancels the previous request.
  const ctrl = useRef<AbortController | null>(null);

  // Load when the address changes.
  useEffect(() => {
    // Nothing to load.
    if (!path) {
      setLoading(false);
      return;
    }
    // Drop the older request.
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setLoading(true);
    setError(null);
    // Fetch.
    get<T>(path, c.signal)
      .then((d) => {
        if (!c.signal.aborted) setData(d);
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError' && !c.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    // Cancel when leaving.
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);

  // reload: fetch again.
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}
