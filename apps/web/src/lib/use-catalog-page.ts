import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createCatalogRequest } from "./catalog-request";
import { errorMessage } from "./format";

export function useCatalogPage<T>(key: string, request: (signal: AbortSignal) => Promise<T>) {
  const latest = useRef({ key, request });
  latest.current = { key, request };
  const [loader] = useState(() => createCatalogRequest<T>());
  const snapshot = useSyncExternalStore(loader.subscribe, loader.getSnapshot, loader.getSnapshot);
  useEffect(() => {
    void loader.load(key, request);
    return loader.cancel;
  }, [loader, key]);
  const reload = useCallback(() => { void loader.load(latest.current.key, latest.current.request); }, [loader]);
  const refresh = useCallback((force = false) => {
    void loader.load(latest.current.key, latest.current.request, true, force);
  }, [loader]);
  const update = useCallback((transform: (data: T) => T) => loader.update(latest.current.key, transform), [loader]);
  const current = snapshot.key === key;
  const data = current ? snapshot.data : null;
  return { data, loading: !current || (snapshot.pending && data === null),
    pending: !current || snapshot.pending,
    error: current && snapshot.error ? errorMessage(snapshot.error) : null,
    reload, refresh, update };
}
