import { createCatalogRequest } from "./catalog-request.ts";

interface SearchPage<T> { items: T[]; total: number; query: string; limit: number }
interface State<T> {
  open: boolean;
  query: string;
  offset: number;
  result: SearchPage<T> | null;
  loading: boolean;
  error: unknown;
}
type Schedule = (callback: () => void) => () => void;

/** 输入/翻页/关闭共用一个请求身份，延迟只用于减轻连续输入时的请求。 */
export function createTranscriptSearch<T>(
  request: (query: string, limit: number, offset: number, signal: AbortSignal) => Promise<SearchPage<T>>,
  schedule: Schedule = (callback) => {
    const timer = setTimeout(callback, 220);
    return () => clearTimeout(timer);
  },
) {
  const loader = createCatalogRequest<SearchPage<T>>();
  let state: State<T> = { open: false, query: "", offset: 0, result: null, loading: false, error: null };
  let stopTimer: (() => void) | null = null;
  let revision = 0;
  let key = "";
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<State<T>>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const cancel = () => { stopTimer?.(); stopTimer = null; loader.cancel(); };
  loader.subscribe(() => {
    const current = loader.getSnapshot();
    if (state.open && current.key === key) {
      publish({ result: current.data, loading: current.pending, error: current.error });
    }
  });
  const run = () => {
    cancel();
    key = JSON.stringify([state.query, state.offset, ++revision]);
    publish({ result: null, loading: state.open && !!state.query, error: null });
    if (!state.open || !state.query) return;
    const { query, offset } = state;
    const requestKey = key;
    stopTimer = schedule(() => {
      stopTimer = null;
      void loader.load(requestKey, (signal) => request(query, 30, offset, signal));
    });
  };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    configure(open: boolean, query: string) {
      const clean = query.trim();
      state = { ...state, open, query: clean, offset: clean === state.query ? state.offset : 0 };
      run();
    },
    page(offset: number) {
      if (!state.open || !state.query) return;
      state = { ...state, offset: Math.max(0, Math.floor(offset)) };
      run();
    },
    retry: run,
    cancel,
  };
}
