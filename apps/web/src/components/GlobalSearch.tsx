import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { type SearchHit, type SearchResult } from "../api";
import { useMediaQuery } from "../lib/use-media-query";
import { formatClock, partLabel } from "../lib/format";
import { navigate } from "../router";
import { CloseIcon, SearchIcon } from "./icons";
import { Pagination } from "./Pagination";
import { ModalSurface } from "./ModalSurface";
import { useTranscriptSearch } from "../lib/use-transcript-search";
import { searchKeyAction } from "../lib/search-navigation";

function highlight(text: string, rawQuery: string): ReactNode[] {
  const needle = rawQuery.trim();
  if (!needle) {
    return [text];
  }
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = lowerText.indexOf(lowerNeedle, cursor);
  while (index >= 0) {
    if (index > cursor) {
      parts.push(text.slice(cursor, index));
    }
    parts.push(
      <mark key={`${index}-${cursor}`}>{text.slice(index, index + needle.length)}</mark>,
    );
    cursor = index + needle.length;
    index = lowerText.indexOf(lowerNeedle, cursor);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

interface Group {
  videoId: string;
  title: string;
  partNumber: number | null;
  hits: SearchHit[];
}

interface ResultsProps {
  query: string;
  result: SearchResult | null;
  loading: boolean;
  error: string | null;
  groups: Group[];
  onPick: (hit: SearchHit) => void;
  onRetry: () => void;
  resultsId: string;
  activeId: string | null;
}

function Results({ query, result, loading, error, groups, onPick, onRetry, resultsId, activeId }: ResultsProps) {
  const clean = query.trim();
  return (
    <div className="global-search-results" aria-busy={loading}>
      <div className="global-search-head">
        <span>字幕搜索</span>
        {result && clean && !loading && !error && <span role="status">{result.total} 处命中</span>}
      </div>
      {loading && <p className="global-search-empty" role="status">正在搜索…</p>}
      {!loading && error && <div className="global-search-empty is-error" role="alert">
        <p>{error}</p><button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>重试搜索</button>
      </div>}
      {!loading && !error && !clean && (
        <p className="global-search-empty">输入关键词，搜索所有已保存的字幕原文。</p>
      )}
      {!loading && !error && clean && groups.length === 0 && (
        <p className="global-search-empty" role="status">没有找到这句字幕，换一种说法试试。</p>
      )}
      <div id={resultsId} role="listbox" aria-label="字幕搜索结果">
      {!loading &&
        !error &&
        groups.map((group) => (
          <section className="global-search-group" key={group.videoId} role="group" aria-label={`${group.title} · ${partLabel(group.partNumber)}`}>
            <div className="global-search-group-head">
              <strong>{group.title}</strong>
              <span>{partLabel(group.partNumber)}</span>
            </div>
            {group.hits.map((hit) => (
              <button
                type="button"
                className="global-search-hit"
                id={`${resultsId}-${hit.segment_id}`}
                role="option"
                aria-selected={activeId === hit.segment_id}
                key={hit.segment_id}
                onClick={() => onPick(hit)}
              >
                <span className="global-search-time mono">
                  {formatClock(hit.start_seconds)}
                </span>
                <span className="global-search-text">
                  {highlight(hit.text, clean)}
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
      <p className="global-search-foot">↑ ↓ 选择 · Enter 打开 · Esc 关闭</p>
    </div>
  );
}

/** 顶栏字幕搜索：桌面浮层、手机全屏 sheet，不占独立路由。 */
export function GlobalSearch() {
  const compact = useMediaQuery("(max-width: 767px)");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = useTranscriptSearch(open, query);
  const { result, loading, error, offset } = search;
  const [selection, setSelection] = useState<{ query: string; offset: number; id: string } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sheetInputRef = useRef<HTMLInputElement | null>(null);
  const composing = useRef(false);
  const id = useId();
  const resultsId = `${id}-results`;

  // 关闭即清空：重开（Esc、点外部、取消、Ctrl+K）从空输入开始，不回填上次关键词。
  const closeSearch = useCallback(() => {
    if (composing.current) return;
    setOpen(false);
    setSelection(null);
    setQuery("");
  }, []);

  useEffect(() => {
    if (!open || compact) {
      return;
    }
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target)) {
        closeSearch();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (searchKeyAction({ key: event.key, keyCode: event.keyCode,
        isComposing: event.isComposing || composing.current }, 0, -1, false).type === "close") {
        closeSearch();
      }
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, compact, closeSearch]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.isComposing && !event.defaultPrevented) {
        const dialogs = Array.from(document.querySelectorAll("dialog[open]"));
        if (dialogs.some((dialog) => !dialog.contains(sheetInputRef.current))) return;
        event.preventDefault();
        setOpen(true);
        (compact ? sheetInputRef : inputRef).current?.focus();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [compact]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      (compact ? sheetInputRef : inputRef).current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, compact]);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const hit of result?.items ?? []) {
      const bucket = map.get(hit.video_id);
      if (bucket) {
        bucket.hits.push(hit);
      } else {
        map.set(hit.video_id, {
          videoId: hit.video_id,
          title: hit.video_title,
          partNumber: hit.part_number,
          hits: [hit],
        });
      }
    }
    return [...map.values()];
  }, [result]);

  const pick = (hit: SearchHit) => {
    const clean = query.trim();
    setOpen(false);
    setSelection(null);
    setQuery("");
    navigate(
      `/videos/${hit.video_id}/transcript?q=${encodeURIComponent(clean)}&t=${hit.start_seconds}`,
    );
  };

  const orderedHits = groups.flatMap((group) => group.hits);
  const activeIndex = selection?.query === query.trim() && selection.offset === offset
    ? orderedHits.findIndex((hit) => hit.segment_id === selection.id) : -1;
  const activeId = !loading && !error && activeIndex >= 0 ? orderedHits[activeIndex]?.segment_id ?? null : null;
  useEffect(() => {
    if (activeId) document.getElementById(`${resultsId}-${activeId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId, resultsId]);
  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const action = searchKeyAction({ key: event.key, keyCode: event.nativeEvent.keyCode,
      isComposing: event.nativeEvent.isComposing || composing.current,
      ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey },
      orderedHits.length, activeIndex, !loading && !error && result?.query === query.trim());
    if (action.type === "none") return;
    event.preventDefault();
    event.stopPropagation();
    if (action.type === "close") closeSearch();
    if (action.type === "select") {
      setSelection({ query: query.trim(), offset, id: orderedHits[action.index]!.segment_id });
    }
    if (action.type === "open") pick(orderedHits[action.index]!);
  };
  const changeQuery = (value: string) => { setQuery(value); setSelection(null); };
  const inputAttributes = {
    role: "combobox" as const, "aria-autocomplete": "list" as const,
    "aria-expanded": open, "aria-controls": open ? resultsId : undefined,
    "aria-activedescendant": activeId ? `${resultsId}-${activeId}` : undefined,
    maxLength: 200,
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: () => { composing.current = false; },
    onBlur: () => { composing.current = false; },
  };

  const results = (
    <><Results
      query={query}
      result={result}
      loading={loading}
      error={error}
      groups={groups}
      onPick={pick}
      onRetry={search.reload}
      resultsId={resultsId}
      activeId={activeId}
    />
    {result && !error && <Pagination total={result.total} offset={offset} limit={30} busy={loading} onChange={(next) => { search.onPage(next); setSelection(null); }} />}</>
  );

  return (
    <div
      className="global-search"
      data-open={open}
      data-tour="search"
      ref={rootRef}
      onBlur={(event) => {
        if (compact) return;
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
          closeSearch();
        }
      }}
    >
      {!compact && (
        <label className="global-search-field">
          <SearchIcon />
          <span className="sr-only">搜索字幕</span>
          <input
            {...inputAttributes}
            ref={inputRef}
            type="search"
            value={query}
            placeholder="搜索字幕原文…"
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onChange={(event) => changeQuery(event.currentTarget.value)}
            onKeyDown={onInputKeyDown}
          />
          {query && (
            <button
              type="button"
              className="global-search-clear"
              aria-label="清空搜索"
              onClick={() => {
                changeQuery("");
                inputRef.current?.focus();
              }}
            >
              <CloseIcon />
            </button>
          )}
        </label>
      )}
      {compact && (
        <button
          type="button"
          className="global-search-trigger icon-btn"
          aria-label="搜索字幕"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}
        >
          <SearchIcon />
        </button>
      )}
      {open && !compact && <div className="global-search-panel">{results}</div>}
      {compact && <ModalSurface open={open} labelledBy={`${id}-heading`} onClose={closeSearch} className="is-search">
          <div className="global-search-sheet">
            <h2 id={`${id}-heading`} className="sr-only">字幕搜索</h2>
            <div className="global-search-sheet-head">
              <label className="global-search-field is-sheet">
                <SearchIcon />
                <span className="sr-only">搜索字幕</span>
                <input
                  {...inputAttributes}
                  ref={sheetInputRef}
                  type="search"
                  value={query}
                  placeholder="搜索字幕原文…"
                  autoComplete="off"
                  onChange={(event) => changeQuery(event.currentTarget.value)}
                  onKeyDown={onInputKeyDown}
                />
              </label>
              {query && <button type="button" className="icon-btn" aria-label="清空搜索"
                onClick={() => { changeQuery(""); sheetInputRef.current?.focus(); }}><CloseIcon /></button>}
              <button type="button" className="btn btn-ghost btn-sm" onClick={closeSearch}>取消</button>
            </div>
            {results}
          </div>
        </ModalSurface>}
    </div>
  );
}
