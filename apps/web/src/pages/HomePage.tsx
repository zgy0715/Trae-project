import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  ContinueItem,
  KnowledgeBaseSummary,
  QaCitation,
  QaResponse,
  QaThreadSummary,
  VideoListItem,
  WatchlistItem,
} from "@knowflow/contracts";

import {
  askQuestion,
  getWatchlist,
  listContinue,
  listExtensionTokens,
  listKnowledgeBases,
  listQaThreads,
  listVideos,
  getLibraryOverview,
  type LibraryOverview,
} from "../api";
import { AnswerCard } from "../components/AnswerCard";
import { ErrorBar } from "../components/Bars";
import { Composer } from "../components/Composer";
import { HomeFirstRun } from "../components/HomeFirstRun";
import { LearningDonut } from "../components/LearningDonut";
import { RecentVideos } from "../components/RecentVideos";
import { ImportVideosDialog } from "../components/ImportVideosDialog";
import { EmptyState } from "../components/EmptyState";
import { SkeletonBlock } from "../components/Skeleton";
import { SourcePanel } from "../components/SourcePanel";
import { errorMessage, formatClock, formatDateTime, partLabel } from "../lib/format";
import { readLastKbId, writeLastKbId } from "../lib/last-kb";
import { loadRecentVideos } from "../lib/recent-videos";
import { PanelSlot, usePanels } from "../lib/panels";
import { statusOf } from "../lib/video-status";
import { Link } from "../router";

const BVID = /(BV[0-9A-Za-z]{10})/;

function extractBvid(text: string): string | null {
  const match = BVID.exec(text);
  return match?.[1] ?? null;
}

interface HomePageProps {
  userId: string;
}

export function HomePage({ userId }: HomePageProps) {
  const { openEvidence } = usePanels();
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[] | null>(null);
  const [videos, setVideos] = useState<VideoListItem[] | null>(null);
  const [continueItems, setContinueItems] = useState<ContinueItem[]>([]);
  const [threads, setThreads] = useState<QaThreadSummary[]>([]);
  const [threadTotal, setThreadTotal] = useState(0);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [watchlistTotal, setWatchlistTotal] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [answer, setAnswer] = useState<QaResponse | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [citation, setCitation] = useState<QaCitation | null>(null);
  const [importText, setImportText] = useState<string | null>(null);
  const [overview, setOverview] = useState<LibraryOverview | null>(null);
  const [recentVideos, setRecentVideos] = useState(() => loadRecentVideos(userId));

  useEffect(() => {
    setRecentVideos(loadRecentVideos(userId));
  }, [userId]);
  const [paired, setPaired] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [kbList, videoList, totals, tokens] = await Promise.all([
        listKnowledgeBases(),
        listVideos({ limit: 6 }),
        getLibraryOverview(),
        listExtensionTokens().catch(() => []),
      ]);
      setKbs(kbList.items);
      setVideos(videoList.items);
      setOverview(totals);
      setPaired(tokens.some((token) => !token.revoked_at));
      // 侧栏数据失败不影响首页主体（例如扩展还没上报过任何进度）。
      const [continueResult, threadResult, watchResult] = await Promise.allSettled([
        listContinue(3),
        listQaThreads({ limit: 3 }),
        getWatchlist(),
      ]);
      if (continueResult.status === "fulfilled") {
        setContinueItems(continueResult.value.items);
      }
      if (threadResult.status === "fulfilled") {
        setThreads(threadResult.value.items);
        setThreadTotal(threadResult.value.total);
      }
      if (watchResult.status === "fulfilled") {
        setWatchlist(watchResult.value.items.slice(0, 4));
        setWatchlistTotal(watchResult.value.total);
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
    if (bvid && /^(?:BV|https:\/\/)/.test(text.trim())) {
      setImportText(text);
      return true;
    }
    if (!scopeId) {
      setAskError("先选择一个知识库再提问；也可以粘贴 BV 号，先把视频保存下来。");
      return false;
    }
    setAskBusy(true);
    setAskError(null);
    try {
      const response = await askQuestion({ type: "kb", ids: [scopeId] }, text, threadId);
      setAnswer(response);
      setThreadId(response.thread_id);
      return true;
    } catch (caught) {
      setAskError(errorMessage(caught));
      return false;
    } finally {
      setAskBusy(false);
    }
  };

  const stats = useMemo(() => {
    if (overview) return overview;
    const all = videos ?? [];
    return {
      videos: all.length,
      parsed: all.filter((video) => video.analysis_status === "succeeded").length,
      segments: all.reduce((sum, video) => sum + video.segment_count, 0),
      kbs: kbs?.length ?? 0,
      threads: threadTotal,
      watchlist: watchlistTotal,
    };
  }, [overview, videos, kbs, threadTotal, watchlistTotal]);

  const loading = kbs === null || videos === null;
  const hasKbs = (kbs?.length ?? 0) > 0;
  const hasVideos = (videos?.length ?? 0) > 0;

  if (!loading && !loadError && !hasVideos) {
    return (
      <HomeFirstRun
        paired={paired}
        importText={importText}
        loadError={loadError}
        onOpenImport={() => setImportText("")}
        onCloseImport={() => setImportText(null)}
        onImported={() => void load()}
        onDismissError={() => setLoadError(null)}
      />
    );
  }

  return (
    <div className="home">
      <section className="home-hero">
        <p className="home-eyebrow">你的视频知识空间</p>
        <h1 className="home-title">看过的，接着用。</h1>
        <p className="home-description">找回一句原话，留住一个好点子。把视频里的方法、观点和灵感，变成随时能用的知识。</p>
        <Composer
          scopes={(kbs ?? []).map((kb) => ({ id: kb.id, name: kb.name }))}
          scopeId={scopeId}
          onScopeChange={handleScopeChange}
          onSubmit={handleSubmit}
          busy={askBusy}
          disabled={false}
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
        <div className="home-shortcuts" data-tour="shortcuts">
          <button type="button" className="btn btn-accent btn-sm" onClick={() => setImportText("")}>+ 添加视频</button>
          <Link className="btn btn-ghost btn-sm" to="/cards">找收藏与笔记</Link>
          <Link className="btn btn-ghost btn-sm" to="/settings?section=pairing">连接 B 站插件</Link>
        </div>
        <RecentVideos videos={recentVideos} />
        {!loading && stats.parsed === 0 && !hasKbs && (
          <section className="home-start" aria-labelledby="home-start-title">
            <div className="home-start-head">
              <h2 className="h2" id="home-start-title">第一次用？按这三步走</h2>
              <p className="inline-note">插件负责读字幕，Web 负责沉淀和提问。</p>
            </div>
            <ol className="home-start-steps">
              <li>
                <span className="home-start-num" aria-hidden="true">1</span>
                <strong>连接 B 站插件</strong>
                <span>在扩展里打开配对，输入一次性配对码；配对后插件才能保存字幕。</span>
                <Link className="btn btn-ghost btn-sm" to="/settings">去配对</Link>
              </li>
              <li>
                <span className="home-start-num" aria-hidden="true">2</span>
                <strong>在 B 站视频页读取字幕</strong>
                <span>点插件面板的「读取字幕」，保存成功后会出现在视频库。</span>
                <a className="btn btn-ghost btn-sm" href="https://www.bilibili.com" target="_blank" rel="noreferrer">打开 B 站</a>
              </li>
              <li>
                <span className="home-start-num" aria-hidden="true">3</span>
                <strong>回来看总结、提问</strong>
                <span>解析完成后看速览、章节和卡片，把相关视频收进知识库。</span>
                <Link className="btn btn-ghost btn-sm" to="/videos">去视频库</Link>
              </li>
            </ol>
            <p className="inline-note">
              视频没有字幕、或插件读不到时，在插件面板的「字幕」页上传 SRT/VTT，再回到视频页解析。
            </p>
          </section>
        )}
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

      <div className="home-dashboard">
        <div className="home-main">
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
              <h2 className="h2">最近的知识库</h2>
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
                {(videos ?? []).slice(0, 6).map((video) => {
                  const status = statusOf(video);
                  return (
                    <Link className="home-row" key={video.id} to={`/videos/${video.id}`}>
                      <span className="home-row-title">{video.title}</span>
                      <span className={`badge ${status.tone}`}>{status.label}</span>
                      <span className="home-row-meta">
                        {partLabel(video.part_number)}
                        {video.duration_seconds
                          ? ` · ${formatClock(video.duration_seconds)}`
                          : ""}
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
        </div>

        <aside className="home-aside">
          <section className="side-card overview-card">
            <div className="block-head" style={{ marginBottom: 0 }}>
              <h2 className="h2">学习概览</h2>
              <span className="block-count">本机</span>
            </div>
            <div className="overview-main">
              <LearningDonut parsed={stats.parsed} total={stats.videos} />
              <div className="overview-copy">
                <strong>
                  {stats.parsed} / {stats.videos} 个视频已解析
                </strong>
                <span>整理好的内容，随时回来继续用。</span>
              </div>
            </div>
            <div className="overview-metrics">
              <Link to="/videos" className="overview-metric">
                <span className="mono">{stats.segments}</span>
                <span>字幕片段</span>
              </Link>
              <Link to="/knowledge" className="overview-metric">
                <span className="mono">{stats.kbs}</span>
                <span>知识库</span>
              </Link>
              <Link to="/conversations" className="overview-metric">
                <span className="mono">{stats.threads}</span>
                <span>对话</span>
              </Link>
              <Link to="/videos?filter=watchlist" className="overview-metric">
                <span className="mono">{stats.watchlist}</span>
                <span>待看</span>
              </Link>
            </div>
          </section>

          <section className="side-card">
            <div className="block-head" style={{ marginBottom: 0 }}>
              <h2 className="h2">最近对话</h2>
              <Link className="side-more" to="/conversations">
                全部
              </Link>
            </div>
            {threads.length === 0 ? (
              <p className="inline-note">问过的问题会留在这里，可回看引用并继续追问。</p>
            ) : (
              <div className="side-list">
                {threads.map((thread) => (
                  <Link
                    className="side-row"
                    key={thread.id}
                    to={`/conversations/${thread.id}`}
                  >
                    <strong>{thread.title}</strong>
                    <span>
                      {thread.scope.label} · {thread.message_count} 条消息
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="side-card">
            <div className="block-head" style={{ marginBottom: 0 }}>
              <h2 className="h2">待看</h2>
              <Link className="side-more" to="/videos?filter=watchlist">
                全部
              </Link>
            </div>
            {watchlist.length === 0 ? (
              <p className="inline-note">在视频详情点「加入待看」，这里会排成清单。</p>
            ) : (
              <div className="side-list">
                {watchlist.map((item) => (
                  <Link className="side-row" key={item.id} to={`/videos/${item.id}`}>
                    <strong>{item.title}</strong>
                    <span>
                      {partLabel(item.part_number)} · {item.segment_count} 段字幕
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {citation && (
        <PanelSlot side="evidence">
          <SourcePanel citation={citation} />
        </PanelSlot>
      )}
      <ImportVideosDialog open={importText !== null} initialText={importText ?? ""}
        onClose={() => setImportText(null)} onImported={() => void load()} />
    </div>
  );
}
