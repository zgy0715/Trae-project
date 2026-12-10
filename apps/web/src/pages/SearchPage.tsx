import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import type { SubtitleSegmentInfo } from "../api";

import { listSegments, listTranscripts, listVideos } from "../api";
import { ErrorBar } from "../components/Bars";
import { ExternalIcon, SearchIcon } from "../components/icons";
import { errorMessage, formatClock } from "../lib/format";
import { Link } from "../router";

interface Hit {
  videoId: string;
  videoTitle: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

type SegmentLike = SubtitleSegmentInfo;

const LIMIT = 120;

/** 把命中的关键词包进 <mark>，不用 innerHTML，避免把字幕当 HTML 解析。 */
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
    parts.push(<mark key={`${index}-${cursor}`}>{text.slice(index, index + needle.length)}</mark>);
    cursor = index + needle.length;
    index = lowerText.indexOf(lowerNeedle, cursor);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export function SearchPage() {
  const [videos, setVideos] = useState<VideoListItem[] | null>(null);
  const [segments, setSegments] = useState<Map<string, SegmentLike[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listVideos({ limit: 100 });
      setVideos(list.items);
      const ready = list.items.filter(
        (item) => item.subtitle_status === "ready" && item.segment_count > 0,
      );
      const entries = await Promise.all(
        ready.map(async (item) => {
          try {
            const tracks = await listTranscripts(item.id);
            const track = tracks[0];
            if (!track) {
              return [item.id, [] as SegmentLike[]] as const;
            }
            const list = await listSegments(track.track_id);
            return [item.id, list] as const;
          } catch {
            return [item.id, [] as SegmentLike[]] as const;
          }
        }),
      );
      setSegments(new Map(entries));
    } catch (caught) {
      setVideos([]);
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hits = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword || !videos) {
      return [];
    }
    const result: Hit[] = [];
    for (const video of videos) {
      const list = segments.get(video.id);
      if (!list) {
        continue;
      }
      for (const segment of list) {
        if (!segment.normalized_text.toLowerCase().includes(keyword)) {
          continue;
        }
        result.push({
          videoId: video.id,
          videoTitle: video.title,
          startSeconds: segment.start_seconds,
          endSeconds: segment.end_seconds,
          text: segment.normalized_text,
        });
        if (result.length >= LIMIT) {
          return result;
        }
      }
    }
    return result;
  }, [videos, segments, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, { title: string; hits: Hit[] }>();
    for (const hit of hits) {
      const bucket = map.get(hit.videoId);
      if (bucket) {
        bucket.hits.push(hit);
      } else {
        map.set(hit.videoId, { title: hit.videoTitle, hits: [hit] });
      }
    }
    return [...map.entries()].map(([videoId, value]) => ({ videoId, ...value }));
  }, [hits]);

  const totalSegments = useMemo(
    () => [...segments.values()].reduce((sum, list) => sum + list.length, 0),
    [segments],
  );

  const searching = query.trim().length > 0;

  return (
    <div>
      <header className="page-head">
        <h1 className="h1">字幕检索</h1>
        <p className="lede">直接搜字幕原文。命中的每一句都能点回原视频的那一秒。</p>
      </header>

      <div className="search-hero">
        <label className="search">
          <SearchIcon />
          <span className="sr-only">搜索字幕原文</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="输入一句你记得的原话"
            autoComplete="off"
            autoFocus
          />
        </label>
        {videos !== null && videos.length > 0 && (
          <p className="stat-strip" aria-label="检索范围">
            <span>
              <b>{videos.length}</b> 个视频
            </span>
            <span>
              <b>{totalSegments}</b> 段字幕
            </span>
            <span>
              <b>{hits.length}</b> 处命中
            </span>
          </p>
        )}
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {loading && <p className="inline-note">正在读取字幕…</p>}

      {!loading && videos !== null && videos.length === 0 && (
        <div className="empty">
          <h2>还没有可检索的字幕</h2>
          <p>在 B 站视频页用插件保存字幕后，就能在这里搜原话。</p>
        </div>
      )}

      {!loading && searching && hits.length === 0 && (
        <div className="empty">
          <h2>没有找到这句话</h2>
          <p>换一种说法，或者只输入其中几个字。</p>
        </div>
      )}

      {!loading && !searching && videos !== null && videos.length > 0 && (
        <div className="empty">
          <h2>输入关键词开始检索</h2>
          <p>当前范围内有 {totalSegments} 段字幕可以搜。</p>
        </div>
      )}

      {grouped.map((group) => (
        <section className="hit-group" key={group.videoId}>
          <div className="hit-group-head">
            <Link className="hit-group-title" to={`/videos/${group.videoId}`}>
              {group.title}
            </Link>
            <span className="hit-group-count">{group.hits.length} 处命中</span>
          </div>
          <div className="hit-quotes">
            {group.hits.map((hit) => (
              <blockquote className="hit-quote" key={`${hit.videoId}-${hit.startSeconds}`}>
                <p>{highlight(hit.text, query)}</p>
                <div className="hit-quote-foot">
                  <span className="mono">
                    {formatClock(hit.startSeconds)}–{formatClock(hit.endSeconds)}
                  </span>
                  <Link
                    className="hit-open"
                    to={`/videos/${hit.videoId}?t=${Math.floor(hit.startSeconds)}`}
                  >
                    <ExternalIcon />
                    打开这一段
                  </Link>
                </div>
              </blockquote>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
