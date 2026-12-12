import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createCatalogRequest } from "./catalog-request";
import { errorMessage } from "./format";

const sharedLoaders = new Map<string, ReturnType<typeof createCatalogRequest<unknown>>>();

/** 退出或切换账号时清空，避免下一个账号短暂看到上一账号的列表。 */
export function clearCatalogCaches(): void {
  sharedLoaders.clear();
}

export function useCatalogPage<T>(
  key: string,
  request: (signal: AbortSignal) => Promise<T>,
  cacheKey?: string,
) {
  const latest = useRef({ key, request });
  latest.current = { key, request };
  const [loader] = useState(() => {
    if (!cacheKey) return createCatalogRequest<T>();
    // 同一页面跨路由卸载后仍保留上次数据，重访先显示旧内容再后台刷新。
    const existing = sharedLoaders.get(cacheKey) as ReturnType<typeof createCatalogRequest<T>> | undefined;
    if (existing) return existing;
    const created = createCatalogRequest<T>();
    sharedLoaders.set(cacheKey, created);
    return created;
  });
  const snapshot = useSyncExternalStore(loader.subscribe, loader.getSnapshot, loader.getSnapshot);
  useEffect(() => {
    // supersede：即使 StrictMode 重放时还挂着上一个请求，也强制用缓存数据再刷一次。
    void loader.load(key, request, true, true);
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
