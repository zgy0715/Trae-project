import { useCallback, useEffect, useMemo, useState } from "react";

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

  const totalSegments = useMemo(
    () => [...segments.values()].reduce((sum, list) => sum + list.length, 0),
    [segments],
  );

  return (
    <div>
      <header className="page-head">
        <h1 className="h1">字幕检索</h1>
        <p className="lede">
          直接搜字幕原文。命中的每一句都能点回原视频的那一秒。
        </p>
        <label className="search" style={{ width: "min(32rem, 100%)", marginTop: "0.5rem" }}>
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
      </header>

      {videos !== null && videos.length > 0 && (
        <div className="metrics" role="group" aria-label="检索范围">
          <div className="metric">
            <span className="metric-value">{videos.length}</span>
            <span className="metric-label">视频</span>
          </div>
          <div className="metric">
            <span className="metric-value">{totalSegments}</span>
            <span className="metric-label">字幕片段</span>
          </div>
          <div className="metric is-accent">
            <span className="metric-value">{hits.length}</span>
            <span className="metric-label">命中</span>
          </div>
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {loading && <p className="inline-note">正在读取字幕…</p>}

      {!loading && videos !== null && videos.length === 0 && (
        <div className="empty">
          <h2>还没有可检索的字幕</h2>
          <p>在 B 站视频页用插件保存字幕后，就能在这里搜原话。</p>
        </div>
      )}

      {!loading && query.trim().length > 0 && hits.length === 0 && (
        <div className="empty">
          <h2>没有找到这句话</h2>
          <p>换一种说法，或者只输入其中几个字。</p>
        </div>
      )}

      {!loading && query.trim().length === 0 && videos !== null && videos.length > 0 && (
        <div className="empty">
          <h2>输入关键词开始检索</h2>
          <p>当前范围内有 {totalSegments} 段字幕可以搜。</p>
        </div>
      )}

      {hits.length > 0 && (
        <ul className="hits">
          {hits.map((hit) => (
            <li key={`${hit.videoId}-${hit.startSeconds}`}>
              <div className="hit-head">
                <Link className="hit-video" to={`/videos/${hit.videoId}`}>
                  {hit.videoTitle}
                </Link>
                <span className="spacer" />
                <span className="mono muted">
                  {formatClock(hit.startSeconds)}–{formatClock(hit.endSeconds)}
                </span>
              </div>
              <p className="hit-text">{hit.text}</p>
              <Link
                className="evidence-chip"
                to={`/videos/${hit.videoId}?t=${Math.floor(hit.startSeconds)}`}
              >
                <ExternalIcon />
                打开这一段
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
