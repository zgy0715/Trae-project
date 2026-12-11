import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { searchTranscripts, type SearchHit, type SearchResult } from "../api";
import { useMediaQuery } from "../lib/use-media-query";
import { errorMessage, formatClock, partLabel } from "../lib/format";
import { navigate } from "../router";
import { CloseIcon, SearchIcon } from "./icons";
import { Pagination } from "./Pagination";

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
}

function Results({ query, result, loading, error, groups, onPick }: ResultsProps) {
  const clean = query.trim();
  return (
    <div className="global-search-results">
      <div className="global-search-head">
        <span>字幕搜索</span>
        {result && clean && <span>{result.total} 处命中</span>}
      </div>
      {loading && <p className="global-search-empty">正在搜索…</p>}
      {!loading && error && <p className="global-search-empty is-error">{error}</p>}
      {!loading && !error && !clean && (
        <p className="global-search-empty">输入关键词，搜索所有已保存的字幕原文。</p>
      )}
      {!loading && !error && clean && groups.length === 0 && (
        <p className="global-search-empty">没有找到这句字幕，换一种说法试试。</p>
      )}
      {!loading &&
        !error &&
        groups.map((group) => (
          <section className="global-search-group" key={group.videoId}>
            <div className="global-search-group-head">
              <strong>{group.title}</strong>
              <span>{partLabel(group.partNumber)}</span>
            </div>
            {group.hits.map((hit) => (
              <button
                type="button"
                className="global-search-hit"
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
      <p className="global-search-foot">Enter 打开第一条 · Esc 关闭</p>
    </div>
  );
}

/** 顶栏字幕搜索：桌面浮层、手机全屏 sheet，不占独立路由。 */
export function GlobalSearch() {
  const compact = useMediaQuery("(max-width: 767px)");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sheetInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !sheetRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      (compact ? sheetInputRef : inputRef).current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, compact]);

  useEffect(() => {
    setOffset(0);
  }, [query]);

  useEffect(() => {
    const clean = query.trim();
    const seq = ++requestSeq.current;
    if (!open || !clean) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(() => {
      searchTranscripts(clean, 30, offset)
        .then((data) => {
          if (seq !== requestSeq.current) {
            return;
          }
          setResult(data);
          setLoading(false);
        })
        .catch((caught) => {
          if (seq !== requestSeq.current) {
            return;
          }
          setResult(null);
          setError(errorMessage(caught));
          setLoading(false);
        });
    }, 220);
    return () => { window.clearTimeout(timer); requestSeq.current += 1; };
  }, [query, open, offset]);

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
    setQuery("");
    navigate(
      `/videos/${hit.video_id}/transcript?q=${encodeURIComponent(clean)}&t=${hit.start_seconds}`,
    );
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key === "Enter" && !loading && result?.query === query.trim() && result.items[0]) {
      event.preventDefault();
      pick(result.items[0]);
    }
  };

  const results = (
    <><Results
      query={query}
      result={result}
      loading={loading}
      error={error}
      groups={groups}
      onPick={pick}
    />
    {result && <Pagination total={result.total} offset={offset} limit={30} busy={loading} onChange={setOffset} />}</>
  );

  return (
    <div className="global-search" data-open={open} ref={rootRef}>
      {!compact && (
        <label className="global-search-field">
          <SearchIcon />
          <span className="sr-only">搜索字幕</span>
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder="搜索字幕原文…"
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={onInputKeyDown}
          />
          {query && (
            <button
              type="button"
              className="global-search-clear"
              aria-label="清空搜索"
              onClick={() => {
                setQuery("");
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
          onClick={() => setOpen(true)}
        >
          <SearchIcon />
        </button>
      )}
      {open && !compact && <div className="global-search-panel">{results}</div>}
      {open &&
        compact &&
        createPortal(
          <div className="global-search-sheet" role="dialog" aria-label="字幕搜索" ref={sheetRef}>
            <div className="global-search-sheet-head">
              <label className="global-search-field is-sheet">
                <SearchIcon />
                <span className="sr-only">搜索字幕</span>
                <input
                  ref={sheetInputRef}
                  type="search"
                  value={query}
                  placeholder="搜索字幕原文…"
                  autoComplete="off"
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={onInputKeyDown}
                />
              </label>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭搜索"
                onClick={() => setOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            {results}
          </div>,
          document.body,
        )}
    </div>
  );
}
