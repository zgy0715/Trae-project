import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import type {
  GraphEdge,
  GraphNode,
  KnowledgeBaseDetail,
  LearningCard,
  LearningVideo,
} from "@knowflow/contracts";

import {
  ApiRequestError,
  deleteKnowledgeBase,
  getCardEvidence,
  getKnowledgeBase,
  removeVideoFromKnowledgeBase,
  updateKnowledgeBase,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { Dialog } from "../components/Dialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { QaPanel } from "../components/QaPanel";
import { SkeletonBlock } from "../components/Skeleton";
import { errorMessage, partLabel } from "../lib/format";
import { Link, navigate } from "../router";

const KnowledgeGraph = lazy(() =>
  import("../components/KnowledgeGraph").then((module) => ({
    default: module.KnowledgeGraph,
  })),
);

const ANALYSIS_LABELS: Record<string, string> = {
  none: "未分析",
  queued: "排队中",
  processing: "分析中",
  succeeded: "已完成",
  failed: "分析失败",
};

interface KnowledgeDetailPageProps {
  kbId: string;
}

export function KnowledgeDetailPage({ kbId }: KnowledgeDetailPageProps) {
  const [kb, setKb] = useState<KnowledgeBaseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [graphCard, setGraphCard] = useState<LearningCard | null>(null);
  const [graphVideo, setGraphVideo] = useState<LearningVideo | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [graphNotice, setGraphNotice] = useState<string | null>(null);
  const graphCloseTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      setKb(await getKnowledgeBase(kbId));
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        setPageError("找不到这个知识库，它可能已被删除。");
      } else {
        setPageError(errorMessage(caught));
      }
    } finally {
      setLoading(false);
    }
  }, [kbId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openRename = () => {
    if (!kb) {
      return;
    }
    setName(kb.name);
    setDescription(kb.description ?? "");
    setRenameError(null);
    setRenameOpen(true);
  };

  const handleRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) {
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await updateKnowledgeBase(kbId, {
        name: name.trim(),
        description: description.trim() || null,
      });
      setRenameOpen(false);
      setNotice("知识库信息已更新。");
      await load();
    } catch (caught) {
      setRenameError(errorMessage(caught));
    } finally {
      setRenameBusy(false);
    }
  };

  const handleDelete = async () => {
    setDeleteBusy(true);
    setError(null);
    try {
      await deleteKnowledgeBase(kbId);
      navigate("/knowledge");
    } catch (caught) {
      setError(errorMessage(caught));
      setDeleteBusy(false);
    }
  };

  const handleRemove = async (videoId: string) => {
    setRemoving(videoId);
    setError(null);
    try {
      await removeVideoFromKnowledgeBase(kbId, videoId);
      setRemoveTarget(null);
      setNotice("已从本库移出；视频本身和卡片不会被删除，其他知识库仍然可用。");
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRemoving(null);
    }
  };

  const openGraphEvidence = useCallback(async (cardId: string | undefined) => {
    if (!cardId) {
      setGraphNotice("待补充证据");
      return;
    }
    try {
      const snapshot = await getCardEvidence(cardId);
      setGraphCard(snapshot.card);
      setGraphVideo(snapshot.video);
      setGraphOpen(true);
      setGraphNotice(null);
    } catch {
      setGraphNotice("证据读取失败，请稍后重试。");
    }
  }, []);

  const handleGraphNode = useCallback(
    (node: GraphNode) => {
      void openGraphEvidence(node.evidence_card_ids[0]);
    },
    [openGraphEvidence],
  );

  const handleGraphEdge = useCallback(
    (edge: GraphEdge) => {
      void openGraphEvidence(edge.evidence_card_ids[0]);
    },
    [openGraphEvidence],
  );

  const closeGraphDrawer = useCallback(() => {
    setGraphOpen(false);
    if (graphCloseTimer.current !== null) {
      window.clearTimeout(graphCloseTimer.current);
    }
    graphCloseTimer.current = window.setTimeout(() => {
      setGraphCard(null);
      graphCloseTimer.current = null;
    }, 240);
  }, []);

  useEffect(() => {
    return () => {
      if (graphCloseTimer.current !== null) {
        window.clearTimeout(graphCloseTimer.current);
      }
    };
  }, []);

  if (loading) {
    return (
      <div aria-busy="true">
        <SkeletonBlock className="skeleton-line skeleton-line-kicker" />
        <SkeletonBlock className="skeleton-line skeleton-line-title" />
        <SkeletonBlock className="skeleton-line skeleton-line-sm" />
        <div className="kb-layout">
          {[0, 1, 2].map((index) => (
            <div className="settings-card skeleton-card" key={index}>
              <SkeletonBlock className="skeleton-line skeleton-line-lg" />
              <SkeletonBlock className="skeleton-line" />
              <SkeletonBlock className="skeleton-line skeleton-line-short" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (pageError || !kb) {
    return (
      <section className="state-panel is-error">
        <h1 className="state-title">无法打开知识库</h1>
        <p>{pageError ?? "知识库数据不完整。"}</p>
        <div className="state-actions">
          <button type="button" className="btn" onClick={() => void load()}>
            重试
          </button>
          <Link className="btn btn-secondary" to="/knowledge">
            返回知识库
          </Link>
        </div>
      </section>
    );
  }

  const crossConcepts = kb.concepts.filter((concept) => concept.video_count > 1).length;
  const maxCards = Math.max(1, ...kb.concepts.map((concept) => concept.card_count));

  return (
    <div>
      <nav className="breadcrumb" aria-label="面包屑">
        <Link to="/knowledge">知识库</Link>
        <span aria-hidden="true"> / </span>
        <span>{kb.name}</span>
      </nav>

      <div className="page-head kb-page-head">
        <div>
          <h1 className="display">{kb.name}</h1>
          <p className="page-sub">{kb.description || "还没有描述。"}</p>
        </div>
        <div className="kb-head-actions">
          <button type="button" className="btn btn-secondary btn-small" onClick={openRename}>
            重命名
          </button>
          {deleteConfirm ? (
            <>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void handleDelete()}
                disabled={deleteBusy}
              >
                {deleteBusy ? "正在删除" : "确认删除"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => setDeleteConfirm(false)}
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setDeleteConfirm(true)}
            >
              删除知识库
            </button>
          )}
        </div>
      </div>

      {deleteConfirm && (
        <div className="inline-warning">
          删除只移除知识库和成员关系，不会删除视频、字幕、分析或卡片。
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <NoticeBar message={notice} />

      <div className="kb-overview" role="group" aria-label="知识库概览">
        <div className="kb-stat">
          <span className="kb-stat-value">{kb.video_count}</span>
          <span className="kb-stat-label">视频</span>
        </div>
        <div className="kb-stat">
          <span className="kb-stat-value">{kb.card_count}</span>
          <span className="kb-stat-label">知识卡片</span>
        </div>
        <div className="kb-stat">
          <span className="kb-stat-value">{kb.concepts.length}</span>
          <span className="kb-stat-label">概念</span>
        </div>
        <div className="kb-stat is-accent">
          <span className="kb-stat-value">{crossConcepts}</span>
          <span className="kb-stat-label">跨视频聚合</span>
        </div>
      </div>

      <div className="kb-figure-wide">
        <Suspense
          fallback={
            <div className="knowledge-graph" aria-busy="true">
              <SkeletonBlock className="skeleton-line skeleton-line-title" />
              <SkeletonBlock className="skeleton-line skeleton-line-sm" />
            </div>
          }
        >
          <KnowledgeGraph
            kbId={kb.id}
            onNodeSelect={handleGraphNode}
            onEdgeSelect={handleGraphEdge}
          />
        </Suspense>
        {graphNotice && (
          <p className="graph-notice" role="status">
            {graphNotice}
          </p>
        )}
      </div>

      <div className="kb-secondary">
        <section className="kb-column" aria-labelledby="kb-videos-title">
          <h2 className="section-title" id="kb-videos-title">
            视频 <span className="section-count">{kb.videos.length}</span>
          </h2>
          {kb.videos.length === 0 ? (
            <div className="empty-state kb-empty">
              <p>这个知识库还没有视频。去视频详情页点“加入知识库”即可。</p>
            </div>
          ) : (
            <ul className="kb-video-list">
              {kb.videos.map((video) => (
                <li className="kb-video-row" key={video.id}>
                  <div className="kb-video-main">
                    <Link to={`/videos/${video.id}`} className="kb-video-title">
                      {video.title}
                    </Link>
                    <span className="fineprint">
                      {partLabel(video.part_number)} · {video.segment_count} 段字幕 ·{" "}
                      {ANALYSIS_LABELS[video.analysis_status] ?? video.analysis_status}
                    </span>
                  </div>
                  {removeTarget === video.id ? (
                    <div className="kb-row-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => void handleRemove(video.id)}
                        disabled={removing === video.id}
                      >
                        {removing === video.id ? "正在移出" : "确认移出"}
                      </button>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => setRemoveTarget(null)}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => setRemoveTarget(video.id)}
                    >
                      移出
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {kb.videos.length > 0 && (
            <p className="kb-video-foot">
              再加视频：去 <Link className="text-link" to="/videos">视频库</Link> 打开详情页，点「加入知识库」。
            </p>
          )}
        </section>

        <section className="kb-column" aria-labelledby="kb-concepts-title">
          <h2 className="section-title" id="kb-concepts-title">
            概念 <span className="section-count">{kb.concepts.length}</span>
          </h2>
          {kb.concepts.length === 0 ? (
            <div className="empty-state kb-empty">
              <p>视频有已发布的分析结果后，这里会出现跨视频概念。</p>
            </div>
          ) : (
            <ul className="kb-concept-list">
              {kb.concepts.map((concept) => (
                <li className="kb-concept-row" key={concept.name}>
                  <div className="kb-concept-main">
                    <div className="kb-concept-line">
                      <span className="kb-concept-name">{concept.name}</span>
                      {concept.video_count > 1 && (
                        <span className="kb-concept-cross">
                          跨 {concept.video_count} 个视频
                        </span>
                      )}
                      <span className="fineprint">{concept.card_count} 张卡片</span>
                    </div>
                    <span className="kb-concept-meter" aria-hidden="true">
                      <i
                        style={{
                          width: `${Math.round((concept.card_count / maxCards) * 100)}%`,
                        }}
                      />
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="kb-qa-wide">
        <QaPanel scope={{ type: "kb", ids: [kb.id] }} title="问这个知识库" />
      </div>

      <Dialog open={renameOpen} title="重命名知识库" onClose={() => setRenameOpen(false)}>
        <form onSubmit={handleRename}>
          <ErrorBar message={renameError} onDismiss={() => setRenameError(null)} />
          <label className="field">
            <span>名称</span>
            <input
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.currentTarget.value)}
              required
            />
          </label>
          <label className="field">
            <span>描述（可选）</span>
            <input
              value={description}
              maxLength={500}
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
          </label>
          <div className="dialog-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setRenameOpen(false)}
            >
              取消
            </button>
            <button type="submit" className="btn" disabled={renameBusy || !name.trim()}>
              {renameBusy ? "正在保存" : "保存"}
            </button>
          </div>
        </form>
      </Dialog>

      <EvidenceDrawer
        card={graphCard}
        video={graphVideo}
        open={graphOpen}
        onClose={closeGraphDrawer}
      />
    </div>
  );
}
