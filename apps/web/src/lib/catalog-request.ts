export interface CatalogState<T> {
  key: string | null;
  data: T | null;
  pending: boolean;
  error: unknown;
}

/** 切换查询立即失效旧请求；失败保留查询身份，后台刷新保留已显示的数据。 */
export function createCatalogRequest<T>() {
  let state: CatalogState<T> = { key: null, data: null, pending: false, error: null };
  let sequence = 0;
  let controller: AbortController | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: CatalogState<T>) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const cancel = () => {
    sequence += 1;
    controller?.abort();
    controller = null;
    // 卸载时也要复位 pending，否则共享 loader 重访会被“仍在加载”挡住后台刷新。
    if (state.pending) publish({ ...state, pending: false });
  };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    cancel,
    update(key: string, transform: (data: T) => T) {
      if (state.key === key && state.data !== null) publish({ ...state, data: transform(state.data) });
    },
    async load(key: string, request: (signal: AbortSignal) => Promise<T>, background = false, supersede = false) {
      if (background && !supersede && state.key === key && state.pending) return;
      cancel();
      const current = sequence;
      const active = new AbortController();
      controller = active;
      const retained = background && state.key === key ? state.data : null;
      publish({ key, data: retained, pending: true, error: null });
      try {
        const data = await request(active.signal);
        if (current !== sequence || active.signal.aborted) return;
        publish({ key, data, pending: false, error: null });
      } catch (error) {
        if (current !== sequence || active.signal.aborted) return;
        // 等待刷新时可能已收藏/编辑；网络失败不能把这些局部更新倒退。
        publish({ key, data: background && state.key === key ? state.data : retained,
          pending: false, error });
      } finally {
        if (controller === active) controller = null;
      }
    },
  };
}
