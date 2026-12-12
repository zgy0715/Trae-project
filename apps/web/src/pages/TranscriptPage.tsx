import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { LearningCard, LearningResult } from "@knowflow/contracts";

import {
  getLearning,
  listSegments,
  listTranscripts,
  type SubtitleSegmentInfo,
  type SubtitleTrackInfo,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { QaWorkbench } from "../components/QaWorkbench";
import { ChevronIcon, ExternalIcon } from "../components/icons";
import { cardTypeLabel, contentKindOf } from "../lib/content-kind";
import { errorMessage, formatClock, formatRange, originalUrlAt } from "../lib/format";
import { Link } from "../router";

const SOURCE_LABELS: Record<string, string> = {
  uploaded_srt: "上传 SRT",
  uploaded_vtt: "上传 VTT",
  page_visible: "页面读取",
};



function highlight(text: string, keyword: string): ReactNode {
  const clean = keyword.trim();
  if (!clean) {
    return text;
  }
  const lower = text.toLowerCase();
  const at = lower.indexOf(clean.toLowerCase());
  if (at < 0) {
    return text;
  }
  return (
    <>
      {text.slice(0, at)}
      <mark className="transcript-hit">{text.slice(at, at + clean.length)}</mark>
      {text.slice(at + clean.length)}
    </>
  );
}

interface TranscriptPageProps {
  videoId: string;
}

/** 字幕阅读器：按句浏览、搜索、看被哪些卡片引用，并直接用某一句提问。 */
export function TranscriptPage({ videoId }: TranscriptPageProps) {
  const [learning, setLearning] = useState<LearningResult | null>(null);
  const [tracks, setTracks] = useState<SubtitleTrackInfo[] | null>(null);
  const [trackId, setTrackId] = useState("");
  const [segments, setSegments] = useState<SubtitleSegmentInfo[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(
    () => new URLSearchParams(window.location.search).get("q")?.trim() ?? "",
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [seed, setSeed] = useState<{ text: string; nonce: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const deepLinkApplied = useRef(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    void Promise.all([getLearning(videoId), listTranscripts(videoId)])
      .then(([learningData, trackList]) => {
        if (!alive) {
          return;
        }
        setLearning(learningData);
        setTracks(trackList);
        setTrackId(trackList[0]?.track_id ?? "");
      })
      .catch((caught) => {
        if (alive) {
          setError(errorMessage(caught));
          setLearning(null);
          setTracks([]);
        }
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [videoId]);

  useEffect(() => {
    if (!trackId) {
      setSegments([]);
      return;
    }
    let alive = true;
    setSegments(null);
    void listSegments(trackId)
      .then((items) => {
        if (alive) {
          setSegments(items);
        }
      })
      .catch((caught) => {
        if (alive) {
          setSegments([]);
          setError(errorMessage(caught));
        }
      });
    return () => {
      alive = false;
    };
  }, [trackId]);

  useEffect(() => {
    if (!segments || segments.length === 0) {
      return;
    }
    setSelectedId((current) =>
      current && segments.some((segment) => segment.segment_id === current)
        ? current
        : (segments[0]?.segment_id ?? null),
    );
  }, [segments]);

  // 顶栏搜索深链：?q=关键词&t=秒，打开后自动定位到命中句。
  useEffect(() => {
    if (!segments || segments.length === 0 || deepLinkApplied.current) {
      return;
    }
    deepLinkApplied.current = true;
    const raw = new URLSearchParams(window.location.search).get("t");
    if (raw === null) {
      return;
    }
    const seconds = Number(raw);
    if (!Number.isFinite(seconds)) {
      return;
    }
    const target =
      segments.find(
        (segment) =>
          seconds >= segment.start_seconds - 0.5 && seconds <= segment.end_seconds + 0.5,
      ) ??
      segments.reduce((best, segment) =>
        Math.abs(segment.start_seconds - seconds) <
        Math.abs(best.start_seconds - seconds)
          ? segment
          : best,
      );
    setSelectedId(target.segment_id);
    window.requestAnimationFrame(() => {
      document
        .getElementById(`segment-${target.segment_id}`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [segments]);

  const cardsBySegment = useMemo(() => {
    const map = new Map<string, LearningCard[]>();
    for (const card of learning?.cards ?? []) {
      for (const evidence of card.evidence) {
        const list = map.get(evidence.segment_id) ?? [];
        if (!list.some((item) => item.id === card.id)) {
          list.push(card);
        }
        map.set(evidence.segment_id, list);
      }
    }
    return map;
  }, [learning]);

  const keyword = query.trim();
  const visible = useMemo(() => {
    const list = segments ?? [];
    if (!keyword) {
      return list;
    }
    const lower = keyword.toLowerCase();
    return list.filter((segment) =>
      segment.normalized_text.toLowerCase().includes(lower),
    );
  }, [segments, keyword]);

  const selected =
    (segments ?? []).find((segment) => segment.segment_id === selectedId) ?? null;
  const selectedCards = selected ? (cardsBySegment.get(selected.segment_id) ?? []) : [];
  const activeTrack = (tracks ?? []).find((track) => track.track_id === trackId) ?? null;
  const duration =
    segments && segments.length > 0
      ? Math.max(...segments.map((segment) => segment.end_seconds))
      : 0;

  const copyAll = async () => {
    if (!segments || segments.length === 0) {
      return;
    }
    const text = segments
      .map((segment) => `[${formatClock(segment.start_seconds)}] ${segment.normalized_text}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`已复制 ${segments.length} 段字幕。`);
    } catch {
      setNotice("浏览器拒绝了复制，请手动选择字幕文本。");
    }
  };

  const askAbout = (segment: SubtitleSegmentInfo) => {
    setSeed({
      text: `请解释这段字幕：「${segment.normalized_text}」`,
      nonce: Date.now(),
    });
    window.requestAnimationFrame(() => {
      document
        .getElementById("transcript-qa")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  if (loading) {
    return <p className="inline-note">正在读取字幕…</p>;
  }

  if (!learning) {
    return (
      <div className="empty">
        <h2>无法打开这个视频</h2>
        <p>{error ?? "视频不存在或已被删除。"}</p>
        <Link className="btn btn-sm" to="/videos">
          返回视频库
        </Link>
      </div>
    );
  }

  return (
    <div className="transcript">
      <header className="page-head">
        <nav className="crumbs" aria-label="面包屑">
          <Link to="/videos">视频库</Link>
          <ChevronIcon />
          <Link to={`/videos/${videoId}`}>{learning.video.title}</Link>
          <ChevronIcon />
          <span>字幕</span>
        </nav>
        <div className="page-head-row">
          <h1 className="h1 is-clamp-2">{learning.video.title}</h1>
          <div className="row-wrap">
            <Link className="btn btn-ghost btn-sm" to={`/videos/${videoId}`}>
              返回视频
            </Link>
            <a
              className="btn btn-ghost btn-sm"
              href={learning.video.original_url}
              target="_blank"
              rel="noreferrer"
            >
              原视频
              <ExternalIcon />
            </a>
          </div>
        </div>
        <div className="meta-row">
          <span className="tag">第 {learning.video.part_number ?? "—"} P</span>
          {activeTrack && (
            <span className="tag">
              {SOURCE_LABELS[activeTrack.source_type] ?? activeTrack.source_type}
            </span>
          )}
          <span className="tag">{segments?.length ?? 0} 段</span>
          {duration > 0 && <span className="tag">{formatClock(duration)}</span>}
          <span className="tag">{learning.cards.length} 张卡片</span>
        </div>
      </header>

      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <NoticeBar message={notice} onDismiss={() => setNotice(null)} />

      {(tracks?.length ?? 0) === 0 ? (
        <div className="empty">
          <h2>这个视频还没有字幕</h2>
          <p>在 B 站视频页用插件读取字幕；读不到时，可在插件面板的「字幕」页上传 SRT/VTT 后再回来。</p>
          <div className="row row-wrap">
            <Link className="btn btn-sm" to={`/videos/${videoId}`}>
              回视频详情
            </Link>
            <Link className="btn btn-ghost btn-sm" to="/settings">
              连接 B 站插件
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="transcript-layout">
            <section className="transcript-main" aria-label="字幕全文">
              <div className="transcript-toolbar">
                <label className="search">
                  <span className="sr-only">搜索字幕</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder="搜一句记得的话"
                    autoComplete="off"
                  />
                </label>
                <span className="inline-note mono">
                  {visible.length} / {segments?.length ?? 0}
                </span>
                <span className="spacer" />
                {(tracks?.length ?? 0) > 1 && (
                  <select
                    className="input"
                    value={trackId}
                    onChange={(event) => setTrackId(event.currentTarget.value)}
                    aria-label="选择字幕轨道"
                  >
                    {tracks?.map((track) => (
                      <option key={track.track_id} value={track.track_id}>
                        {SOURCE_LABELS[track.source_type] ?? track.source_type} ·{" "}
                        {track.segment_count} 段
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyAll()}>
                  复制全文
                </button>
              </div>

              {segments === null && <p className="inline-note">正在读取字幕片段…</p>}

              {segments !== null && visible.length === 0 && (
                <p className="empty transcript-empty">
                  {keyword ? "没有匹配这句话的字幕。" : "字幕是空的。"}
                </p>
              )}

              <ol className="transcript-lines">
                {visible.map((segment) => {
                  const cited = cardsBySegment.get(segment.segment_id)?.length ?? 0;
                  return (
                    <li
                      key={segment.segment_id}
                      id={`segment-${segment.segment_id}`}
                      className={`transcript-line${segment.segment_id === selectedId ? " is-selected" : ""}`}
                    >
                      <button
                        type="button"
                        className="transcript-row"
                        onClick={() => setSelectedId(segment.segment_id)}
                      >
                        <span className="transcript-time mono">
                          {formatClock(segment.start_seconds)}
                        </span>
                        <span className="transcript-text">
                          {highlight(segment.normalized_text, keyword)}
                        </span>
                        {cited > 0 && (
                          <span className="transcript-cardcount">{cited} 卡</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>

            <aside className="transcript-side">
              <section className="transcript-card">
                <div className="transcript-card-head">
                  <span className="transcript-card-title">字幕来源</span>
                  {activeTrack && (
                    <span className="badge is-idle">
                      {SOURCE_LABELS[activeTrack.source_type] ?? activeTrack.source_type}
                    </span>
                  )}
                </div>
                {activeTrack ? (
                  <dl className="kv">
                    <div>
                      <dt>文件</dt>
                      <dd className="mono">{activeTrack.file_name}</dd>
                    </div>
                    <div>
                      <dt>片段</dt>
                      <dd>{activeTrack.segment_count} 段</dd>
                    </div>
                    <div>
                      <dt>解析版本</dt>
                      <dd className="mono">{activeTrack.pipeline_version}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="inline-note">还没有字幕轨道。</p>
                )}
              </section>

              {selected && (
                <section className="transcript-card">
                  <div className="transcript-card-head">
                    <span className="transcript-card-title">
                      第 {selected.segment_index + 1} 句
                    </span>
                    <span className="mono muted">
                      {formatRange(selected.start_seconds, selected.end_seconds)}
                    </span>
                  </div>
                  <p className="transcript-quote">{selected.normalized_text}</p>
                  <p className="inline-note mono">
                    segment {selected.segment_id.slice(0, 8)}
                  </p>
                  <div className="row-wrap">
                    <a
                      className="evidence-chip"
                      href={originalUrlAt(learning.video.original_url, selected.start_seconds)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalIcon />
                      在 B 站打开
                    </a>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => askAbout(selected)}
                    >
                      用这段提问
                    </button>
                  </div>

                  <div className="transcript-cited">
                    <p className="transcript-cited-title">
                      被 {selectedCards.length} 张卡片引用
                    </p>
                    {selectedCards.length === 0 ? (
                      <p className="inline-note">还没有卡片引用这一句。</p>
                    ) : (
                      <ul className="transcript-cited-list">
                        {selectedCards.map((card) => (
                          <li key={card.id}>
                            <span className={`card-type is-${card.type}`}>
                              {cardTypeLabel(contentKindOf(learning.video), card.type)}
                            </span>
                            <span>{card.user_title ?? card.title}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}

              <p className="inline-note">
                点一句字幕查看时间、被引用情况，或直接用它提问；回答仍只使用当前视频的证据。
              </p>
            </aside>
          </div>

          <section className="block transcript-qa" id="transcript-qa">
            <QaWorkbench
              scope={{ type: "video", ids: [videoId] }}
              title="问这段字幕"
              layout="split"
              seedQuestion={seed?.text}
              seedNonce={seed?.nonce}
            />
          </section>
        </>
      )}
    </div>
  );
}