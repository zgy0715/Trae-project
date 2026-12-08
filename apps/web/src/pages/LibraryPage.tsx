import { useCallback, useEffect, useRef, useState } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { createAnalysis, listVideos } from "../api";
import { ErrorBar } from "../components/Bars";
import { Reveal } from "../components/Reveal";
import { LibrarySkeleton } from "../components/Skeleton";
import { errorMessage, formatDateTime, newIdempotencyKey, partLabel } from "../lib/format";
import { useVisibleInterval } from "../lib/use-visible-interval";
import { Link, navigate } from "../router";

interface LibraryPageProps {
  query: string;
  onQueryChange: (value: string) => void;
}

function statusOf(video: VideoListItem): { label: string; tone: string } {
  switch (video.analysis_status) {
    case "succeeded":
      return { label: "已完成", tone: "is-ok" };
    case "failed":
      return { label: "分析失败", tone: "is-error" };
    case "processing": {
      const progress = video.active_job?.progress;
      return {
        label:
          typeof progress === "number"
            ? `分析中 ${Math.round(progress * 100)}%`
            : "分析中",
        tone: "is-processing",
      };
    }
    case "queued":
      return { label: "排队中", tone: "is-processing" };
    default:
      return { label: "未分析", tone: "is-idle" };
  }
}

function segmentLabel(video: VideoListItem): string {
  if (video.subtitle_status !== "ready" || video.segment_count === 0) {
    return "尚无字幕";
  }
  return `${video.segment_count} 段字幕`;
}

export function LibraryPage({ query, onQueryChange }: LibraryPageProps) {
  const [videos, setVideos] = useState<VideoListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  const sequence = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const id = sequence.current + 1;
    sequence.current = id;
    setVideos(null);
    setError(null);
    listVideos({ limit: 100, q: debouncedQuery })
      .then((result) => {
        if (sequence.current === id) {
          setVideos(result.items);
        }
      })
      .catch((caught: unknown) => {
        if (sequence.current === id) {
          setVideos([]);
          setError(errorMessage(caught));
        }
      });
  }, [debouncedQuery]);

  const refresh = useCallback(async () => {
    try {
      const result = await listVideos({ limit: 100, q: debouncedQuery });
      setVideos(result.items);
    } catch {
      // 轮询失败保留当前列表，下一次继续尝试。
    }
  }, [debouncedQuery]);

  const hasActiveJob = (videos ?? []).some((video) => video.active_job !== null);
  useVisibleInterval(() => void refresh(), 2000, hasActiveJob);

  const handleStart = async (video: VideoListItem) => {
    setBusyId(video.id);
    setError(null);
    try {
      await createAnalysis(video.id, newIdempotencyKey("web"));
      navigate(`/videos/${video.id}`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  };

  const searching = debouncedQuery.length > 0;

  const list = videos ?? [];
  const doneCount = list.filter((video) => video.analysis_status === "succeeded").length;
  const segmentTotal = list.reduce((sum, video) => sum + video.segment_count, 0);
  const termSet = new Set<string>();
  list.forEach((video) => {
    video.quick_summary?.key_terms.forEach((term) => termSet.add(term));
  });

  return (
    <div>
      <div className="page-head">
        <h1 className="display">视频库</h1>
        <p className="page-sub">看过的课程会沉淀在这里，每一条结论都能回到原视频。</p>
      </div>

      <label className="search-field library-search-mobile">
        <span className="sr-only">搜索视频</span>
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          placeholder="搜索视频"
          autoComplete="off"
        />
      </label>

      {videos !== null && videos.length > 0 && (
        <div className="library-stats" role="group" aria-label="视频库概览">
          <div className="library-stat">
            <span className="kb-stat-value">{list.length}</span>
            <span className="kb-stat-label">已保存视频</span>
          </div>
          <div className="library-stat">
            <span className="kb-stat-value">{doneCount}</span>
            <span className="kb-stat-label">已完成分析</span>
          </div>
          <div className="library-stat">
            <span className="kb-stat-value">{segmentTotal.toLocaleString()}</span>
            <span className="kb-stat-label">字幕片段</span>
          </div>
          <div className="library-stat">
            <span className="kb-stat-value">{termSet.size}</span>
            <span className="kb-stat-label">覆盖概念</span>
          </div>
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {videos === null && <LibrarySkeleton />}

      {videos !== null && videos.length === 0 && (
        <div className="empty-state">
          {searching ? (
            <>
              <h2>没有找到匹配的视频</h2>
              <p>换一个关键词试试，或清空搜索查看全部视频。</p>
              <button type="button" className="btn btn-secondary" onClick={() => onQueryChange("")}>
                清空搜索
              </button>
            </>
          ) : (
            <>
              <h2>视频库还是空的</h2>
              <p>在 B 站视频页用扩展保存字幕后，视频会自动出现在这里。</p>
            </>
          )}
        </div>
      )}

      {videos !== null && videos.length > 0 && (
        <div className="video-grid">
          {videos.map((video, index) => {
            const status = statusOf(video);
            const canAnalyze = video.subtitle_status === "ready" && video.segment_count > 0;
            return (
              <Reveal key={video.id} index={index} className="video-card-shell">
                <article className="video-card">
                  <h2>
                    <Link to={`/videos/${video.id}`}>{video.title}</Link>
                  </h2>
                  <div className="video-meta-row">
                    <span>
                      {partLabel(video.part_number)} · {segmentLabel(video)}
                    </span>
                    <span className={`badge ${status.tone}`}>{status.label}</span>
                  </div>

                  {video.quick_summary ? (
                    <p className="quick-preview">{video.quick_summary.headline}</p>
                  ) : (
                    <p className="video-meta">
                      {canAnalyze ? "还没有生成学习结果。" : "先保存字幕，才能开始分析。"}
                    </p>
                  )}

                  {video.quick_summary && video.quick_summary.key_terms.length > 0 && (
                    <div className="chips card-terms">
                      {video.quick_summary.key_terms.slice(0, 3).map((term) => (
                        <span className="chip" key={term}>
                          {term}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="card-footer">
                    <span className="video-meta">{formatDateTime(video.updated_at)}</span>
                    {video.analysis_status === "succeeded" ? (
                      <Link className="text-link" to={`/videos/${video.id}`}>
                        查看学习结果
                      </Link>
                    ) : video.analysis_status === "failed" ? (
                      <Link className="text-link" to={`/videos/${video.id}`}>
                        查看失败原因
                      </Link>
                    ) : video.active_job ? (
                      <Link className="text-link" to={`/videos/${video.id}`}>
                        查看进度
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => void handleStart(video)}
                        disabled={!canAnalyze || busyId === video.id}
                        title={canAnalyze ? undefined : "先保存字幕，才能开始分析"}
                      >
                        {busyId === video.id ? "正在创建" : "开始分析"}
                      </button>
                    )}
                  </div>
                </article>
              </Reveal>
            );
          })}
        </div>
      )}
    </div>
  );
}
