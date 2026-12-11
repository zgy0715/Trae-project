import { useEffect, useState, useSyncExternalStore } from "react";
import { searchTranscripts } from "../api";
import { createTranscriptSearch } from "./transcript-search";
import { errorMessage } from "./format";

export function useTranscriptSearch(open: boolean, query: string) {
  const [search] = useState(() => createTranscriptSearch(searchTranscripts));
  const state = useSyncExternalStore(search.subscribe, search.getSnapshot, search.getSnapshot);
  const clean = query.trim();
  useEffect(() => {
    search.configure(open, clean);
    return search.cancel;
  }, [open, clean, search]);
  const current = open && !!clean && state.open && state.query === clean;
  const loading = open && !!clean && (!current || state.loading);
  return { result: current ? state.result : null, loading, offset: current ? state.offset : 0,
    error: current && state.error ? errorMessage(state.error) : null,
    onPage: search.page,
    reload: search.retry,
  };
}
