import { useCallback, useEffect, useState } from "react";

import type {
  ContinueItem,
  KnowledgeBaseSummary,
  QaCitation,
  QaResponse,
  VideoListItem,
} from "@knowflow/contracts";

import {
  askQuestion,
  listContinue,
  listKnowledgeBases,
  listVideos,
} from "../api";
import { AnswerCard } from "../components/AnswerCard";
import { ErrorBar } from "../components/Bars";
import { Composer } from "../components/Composer";
import { EmptyState } from "../components/EmptyState";
import { SkeletonBlock } from "../components/Skeleton";
import { SourcePanel } from "../components/SourcePanel";
import { errorMessage, formatClock, formatDateTime, partLabel } from "../lib/format";
import { readLastKbId, writeLastKbId } from "../lib/last-kb";
import { PanelSlot, usePanels } from "../lib/panels";
import { statusOf } from "../lib/video-status";
import { Link, navigate } from "../router";

const BVID = /(BV[0-9A-Za-z]{10})/;

function extractBvid(text: string): string | null {
  const match = BVID.exec(text);
  return match?.[1] ?? null;
}

/** 登录后的工作台首页：一个大输入框 + 最近工作区 + 最近解析。 */
export function HomePage() {
  const { openEvidence } = usePanels();
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[] | null>(null);
  const [videos, setVideos] = useState<VideoListItem[] | null>(null);
  const [continueItems, setContinueItems] = useState<ContinueItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [answer, setAnswer] = useState<QaResponse | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [citation, setCitation] = useState<QaCitation | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [kbList, videoList] = await Promise.all([
        listKnowledgeBases(),
        listVideos({ limit: 5 }),
      ]);
      setKbs(kbList.items);
      setVideos(videoList.items);
      // 继续看失败不影响首页其余内容（例如扩展还没上报过任何进度）。
      try {
        const continueList = await listContinue(3);
        setContinueItems(continueList.items);
      } catch {
        setContinueItems([]);
      }
    } catch (caught) {
      setLoadError(errorMessage(caught));
      setKbs([]);
      setVideos([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 默认范围：最近用过的库；只有一个库时直接选中；多个库且没记录时留给用户选。
  useEffect(() => {
    if (!kbs || kbs.length === 0) {
      setScopeId(null);
      return;
    }
    const last = readLastKbId();
    if (last && kbs.some((kb) => kb.id === last)) {
      setScopeId(last);
      return;
    }
    setScopeId(kbs.length === 1 ? (kbs[0]?.id ?? null) : null);
  }, [kbs]);

  const handleScopeChange = (next: string) => {
    setScopeId(next);
    writeLastKbId(next);
    setThreadId(null);
    setAnswer(null);
  };

  const handleSubmit = async (text: string) => {
    const bvid = extractBvid(text);
    if (bvid) {
      navigate(`/videos?q=${encodeURIComponent(bvid)}`);
      return;
    }
    if (!scopeId) {
      return;
    }
    setAskBusy(true);
    setAskError(null);
    try {
      const response = await askQuestion({ type: "kb", ids: [scopeId] }, text, threadId);
      setAnswer(response);
      setThreadId(response.thread_id);
    } catch (caught) {
      setAskError(errorMessage(caught));
    } finally {
      setAskBusy(false);
    }
  };

  const loading = kbs === null || videos === null;
  const hasKbs = (kbs?.length ?? 0) > 0;
  const hasVideos = (videos?.length ?? 0) > 0;

  return (
    <div className="home">
      <section className="home-hero">
        <h1 className="home-title">把看过的视频，变成能问的知识库</h1>
        <Composer
          scopes={(kbs ?? []).map((kb) => ({ id: kb.id, name: kb.name }))}
          scopeId={scopeId}
          onScopeChange={handleScopeChange}
          onSubmit={(text) => void handleSubmit(text)}
          busy={askBusy}
          disabled={!scopeId}
          hint={
            !hasKbs && !loading ? (
              <span className="inline-note">
                先<Link to="/knowledge">创建一个知识库</Link>
              </span>
            ) : !scopeId && !loading ? (
              <span className="inline-note">先选一个知识库</span>
            ) : null
          }
        />
        <ErrorBar message={askError} onDismiss={() => setAskError(null)} />
        {answer && (
          <div className="home-answer reading">
            <AnswerCard
              response={answer}
              onCitation={(next) => {
                setCitation(next);
                openEvidence();
              }}
            />
          </div>
        )}
      </section>

      <ErrorBar message={loadError} onDismiss={() => setLoadError(null)} />

      {continueItems.length > 0 && (
        <section className="home-section">
          <h2 className="h2">继续看</h2>
          <div className="continue-grid">
            {continueItems.map((item) => (
              <article className="continue-card" key={item.video_id}>
                <a
                  className="continue-main"
                  href={item.resume_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <strong className="continue-title">{item.title}</strong>
                  <span className="continue-chapter">
                    {item.chapter
                      ? `第 ${item.chapter.index ?? "—"} 章 · ${item.chapter.title}`
                      : partLabel(item.part_number)}
                  </span>
                </a>
                <div
                  className="continue-progress"
                  role="progressbar"
                  aria-label="观看进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round((item.percent ?? 0) * 100)}
                >
                  <span style={{ transform: `scaleX(${item.percent ?? 0})` }} />
                </div>
                <div className="continue-meta">
                  <span>
                    看到 {formatClock(item.position_seconds)}
                    {item.duration_seconds
                      ? ` / ${formatClock(item.duration_seconds)}`
                      : ""}
                  </span>
                  <Link to={`/videos/${item.video_id}`}>查看要点</Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="home-section">
        <h2 className="h2">最近工作区</h2>
        {loading ? (
          <div className="home-grid" aria-busy="true">
            <SkeletonBlock className="sk-line is-lg" />
            <SkeletonBlock className="sk-line is-lg" />
            <SkeletonBlock className="sk-line is-lg" />
          </div>
        ) : hasKbs ? (
          <div className="home-grid">
            {(kbs ?? []).slice(0, 6).map((kb) => (
              <Link className="home-card" key={kb.id} to={`/knowledge/${kb.id}`}>
                <strong>{kb.name}</strong>
                <span className="home-card-meta">
                  {kb.video_count} 个视频 · 更新 {formatDateTime(kb.updated_at)}
                </span>
              </Link>
            ))}
            <Link className="home-card is-new" to="/knowledge">
              <strong>+ 新建知识库</strong>
              <span className="home-card-meta">把相关视频收在一起</span>
            </Link>
          </div>
        ) : (
          <EmptyState
            title="还没有知识库"
            body="先在 B 站视频页用插件保存字幕并解析，再把视频收进知识库。"
            actions={
              <>
                <Link className="btn btn-sm" to="/videos">
                  去视频库
                </Link>
                <Link className="btn btn-ghost btn-sm" to="/settings">
                  配对插件
                </Link>
              </>
            }
          />
        )}
      </section>

      <section className="home-section">
        <h2 className="h2">最近解析</h2>
        {loading ? (
          <div className="home-list" aria-busy="true">
            <SkeletonBlock className="sk-line" />
            <SkeletonBlock className="sk-line" />
            <SkeletonBlock className="sk-line" />
          </div>
        ) : hasVideos ? (
          <div className="home-list">
            {(videos ?? []).map((video) => {
              const status = statusOf(video);
              return (
                <Link className="home-row" key={video.id} to={`/videos/${video.id}`}>
                  <span className="home-row-title">{video.title}</span>
                  <span className={`badge ${status.tone}`}>{status.label}</span>
                  <span className="home-row-meta">
                    {partLabel(video.part_number)}
                    {video.duration_seconds ? ` · ${formatClock(video.duration_seconds)}` : ""}
                    {video.segment_count > 0 ? ` · ${video.segment_count} 段字幕` : ""}
                  </span>
                </Link>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="还没有解析过的视频"
            body="在 B 站视频页用插件读取字幕，回到这里就能看到解析进度与结果。"
            actions={
              <Link className="btn btn-sm" to="/videos">
                去视频库
              </Link>
            }
          />
        )}
      </section>

      <PanelSlot side="evidence">
        {citation && <SourcePanel citation={citation} />}
      </PanelSlot>
    </div>
  );
}
