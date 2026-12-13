import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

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
  exportKnowledgeBaseJson,
  exportKnowledgeBaseMarkdown,
  getCardEvidence,
  getKnowledgeBase,
  removeVideoFromKnowledgeBase,
  updateKnowledgeBase,
} from "../api";
import { AddVideosDialog } from "../components/AddVideosDialog";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { KbActionsMenu } from "../components/KbActionsMenu";
import { KbDeleteDialog } from "../components/KbDeleteDialog";
import { CrossKbPanel } from "../components/CrossKbPanel";
import { Dialog } from "../components/Dialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { KnowledgeGraph } from "../components/KnowledgeGraph";
import { QaWorkbench } from "../components/QaWorkbench";
import { SkeletonBlock } from "../components/Skeleton";
import {
  ChevronIcon,
  DownloadIcon,
  EditIcon,
  PlusIcon,
} from "../components/icons";
import { errorMessage, partLabel } from "../lib/format";
import { Link, navigate } from "../router";

const ANALYSIS_LABELS: Record<string, string> = {
  none: "未解析",
  queued: "排队中",
  processing: "解析中",
  succeeded: "已解析",
  failed: "解析失败",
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
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [graphCard, setGraphCard] = useState<LearningCard | null>(null);
  const [graphVideo, setGraphVideo] = useState<LearningVideo | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [graphNotice, setGraphNotice] = useState<string | null>(null);
  const graphCloseTimer = useRef<number | null>(null);
  const [exportConfirm, setExportConfirm] = useState<"markdown" | "json" | null>(null);
  const [exporting, setExporting] = useState(false);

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

  const toggleArchive = async () => {
    if (!kb) {
      return;
    }
    setArchiveBusy(true);
    setError(null);
    try {
      const archived = kb.archived_at === null;
      await updateKnowledgeBase(kbId, { archived });
      setNotice(
        archived
          ? "已归档；视频、卡片和对话都还在，可在「已归档」列表恢复。"
          : "已恢复使用。",
      );
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setArchiveBusy(false);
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

  const handleExportMarkdown = () => {
    setExportConfirm("markdown");
  };

  const handleExportJson = () => {
    setExportConfirm("json");
  };

  const handleConfirmExport = async () => {
    if (exportConfirm === null || !kb) {
      return;
    }
    setExporting(true);
    setError(null);
    try {
      const filename = `${kb.name}.${exportConfirm === "json" ? "json" : "md"}`;
      const blob =
        exportConfirm === "json"
          ? await exportKnowledgeBaseJson(kbId)
          : await exportKnowledgeBaseMarkdown(kbId);
      triggerDownload(blob, filename);
      setNotice(`已导出 ${exportConfirm === "json" ? "JSON" : "Markdown"} 文件。`);
      setExportConfirm(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setExporting(false);
    }
  };

  const openGraphEvidence = useCallback(async (cardId: string | undefined) => {
    if (!cardId) {
      setGraphNotice("这个节点暂时没有可展示的卡片证据。");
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
    }, 480);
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
        <div className="page-head">
          <SkeletonBlock className="sk-line is-sm" />
          <SkeletonBlock className="sk-line is-lg" />
          <SkeletonBlock className="sk-line is-short" />
        </div>
        <SkeletonBlock className="sk-line is-lg" />
      </div>
    );
  }

  if (pageError || !kb) {
    return (
      <div className="empty">
        <h2>无法打开知识库</h2>
        <p>{pageError ?? "知识库数据不完整。"}</p>
        <div className="row">
          <button type="button" className="btn" onClick={() => void load()}>
            重试
          </button>
          <Link className="btn btn-ghost" to="/knowledge">
            返回知识库
          </Link>
        </div>
      </div>
    );
  }

  const crossConcepts = kb.concepts.filter((concept) => concept.video_count > 1).length;

  return (
    <div>
      <header className="page-head">
        <nav className="crumbs" aria-label="面包屑">
          <Link to="/knowledge">知识库</Link>
          <ChevronIcon />
          <span>{kb.name}</span>
        </nav>

        <div className="page-head-row">
          <h1 className="h1">{kb.name}</h1>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAddOpen(true)}
            >
              <PlusIcon />
              加入视频
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleExportMarkdown()}
            >
              <DownloadIcon />
              Markdown
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleExportJson()}
            >
              <DownloadIcon />
              JSON
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={openRename}>
              <EditIcon />
              编辑名称
            </button>
            <KbActionsMenu
              archived={Boolean(kb.archived_at)}
              busy={archiveBusy || deleteBusy}
              onArchive={() => void toggleArchive()}
              onDelete={() => setDeleteConfirm(true)}
            />
          </div>
        </div>

        <p className="lede">{kb.description || "还没有描述。"}</p>
        {kb.archived_at && (
          <p className="inline-note">
            已归档 · 仅在「已归档」列表中出现；内容仍可查看，可随时恢复。
          </p>
        )}
      </header>

      <div className="metrics" role="group" aria-label="知识库概览">
        <div className="metric">
          <span className="metric-value">{kb.video_count}</span>
          <span className="metric-label">视频</span>
        </div>
        <div className="metric">
          <span className="metric-value">{kb.card_count}</span>
          <span className="metric-label">要点卡片</span>
        </div>
        <div className="metric">
          <span className="metric-value">{kb.concepts.length}</span>
          <span className="metric-label">主题</span>
        </div>
        <div className="metric is-accent">
          <span className="metric-value">{crossConcepts}</span>
          <span className="metric-label">跨视频主题</span>
        </div>
      </div>

      {deleteConfirm && (
        <div className="banner" role="status" style={{ marginBottom: "1rem" }}>
          <span className="banner-text">
            删除只移除知识库和成员关系，不会删除视频、字幕、解析结果或卡片。
          </span>
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <NoticeBar message={notice} onDismiss={() => setNotice(null)} />

      <section className="block" id="kb-videos">
        <div className="block-head">
          <h2 className="h2">视频</h2>
          <span className="block-count">{kb.videos.length} 个</span>
        </div>
        {kb.videos.length === 0 ? (
          <div className="empty">
            <p>这个知识库还没有视频。把相关视频加进来，才能跨视频看主题和提问。</p>
            <div className="row row-wrap">
              <button type="button" className="btn btn-sm" onClick={() => setAddOpen(true)}>
                加入视频
              </button>
              <Link className="btn btn-ghost btn-sm" to="/videos">
                去视频库
              </Link>
            </div>
          </div>
        ) : (
          <div className="vlist">
            {kb.videos.map((video) => (
              <div className="vrow" key={video.id}>
                <div className="vrow-main">
                  <div className="vrow-title-row">
                    <h3 className="vrow-title">
                      <Link to={`/videos/${video.id}`}>{video.title}</Link>
                    </h3>
                    <span className="badge is-idle">
                      {ANALYSIS_LABELS[video.analysis_status] ?? video.analysis_status}
                    </span>
                  </div>
                  <div className="vrow-meta">
                    <span>{partLabel(video.part_number)}</span>
                    <span>{video.segment_count} 段字幕</span>
                  </div>
                </div>
                <div className="vrow-side">
                  {removeTarget === video.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => void handleRemove(video.id)}
                        disabled={removing === video.id}
                      >
                        {removing === video.id ? "移出中" : "确认移出"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setRemoveTarget(null)}
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={() => setRemoveTarget(video.id)}
                    >
                      移出
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="block" id="kb-concepts">
        <div className="block-head">
          <h2 className="h2">主题</h2>
          <span className="block-count">{kb.concepts.length} 个</span>
        </div>
        {kb.concepts.length === 0 ? (
          <p className="muted">视频有已发布的解析结果后，这里会出现跨视频主题。</p>
        ) : (
          <div className="concepts">
            {kb.concepts.map((concept) => (
              <span className="concept" key={concept.name}>
                {concept.name}
                <span className="concept-count">
                  {concept.card_count} 卡
                  {concept.video_count > 1 ? ` · ${concept.video_count} 视频` : ""}
                </span>
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="block" id="kb-qa">
        <QaWorkbench
          scope={{ type: "kb", ids: [kb.id] }}
          title="问这个知识库"
          examples={[
            "这个知识库里最核心的几个主题是什么？",
            "哪些主题在多个视频里都出现过？",
            "有没有互相矛盾的说法？",
          ]}
        />
      </section>

      <details
        className="block kb-advanced"
        onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
      >
        <summary>高级：主题图谱与跨库候选</summary>
        {advancedOpen && (
          <div className="stack" style={{ marginTop: "1rem" }}>
            <KnowledgeGraph
              kbId={kb.id}
              onNodeSelect={handleGraphNode}
              onEdgeSelect={handleGraphEdge}
              onCardEvidence={(cardId) => void openGraphEvidence(cardId)}
            />
            {graphNotice && (
              <p className="inline-note" role="status">
                {graphNotice}
              </p>
            )}
            <CrossKbPanel
              kbId={kb.id}
              kbName={kb.name}
              onGraphNode={handleGraphNode}
              onGraphEdge={handleGraphEdge}
            />
          </div>
        )}
      </details>

      <AddVideosDialog
        kbId={kbId}
        open={addOpen}
        memberIds={kb.videos.map((video) => video.id)}
        onClose={() => setAddOpen(false)}
        onAdded={(count) => {
          setAddOpen(false);
          setNotice(`已加入 ${count} 个视频。`);
          void load();
        }}
      />

      <Dialog open={renameOpen} title="编辑知识库" onClose={() => setRenameOpen(false)}>
        <form className="stack" onSubmit={handleRename}>
          <ErrorBar message={renameError} onDismiss={() => setRenameError(null)} />
          <label className="field">
            <span>名称</span>
            <input
              className="input"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.currentTarget.value)}
              required
            />
          </label>
          <label className="field">
            <span>描述（可选）</span>
            <input
              className="input"
              value={description}
              maxLength={500}
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
          </label>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-ghost" onClick={() => setRenameOpen(false)}>
              取消
            </button>
            <button type="submit" className="btn" disabled={renameBusy || !name.trim()}>
              {renameBusy ? "正在保存" : "保存"}
            </button>
          </div>
        </form>
      </Dialog>

      <KbDeleteDialog
        open={deleteConfirm}
        name={kb.name}
        busy={deleteBusy}
        error={error}
        onClose={() => setDeleteConfirm(false)}
        onDismissError={() => setError(null)}
        onConfirm={() => void handleDelete()}
      />

      <Dialog
        open={exportConfirm !== null}
        title="导出确认"
        onClose={() => setExportConfirm(null)}
      >
        <div className="stack">
          <p className="muted">
            导出将下载当前知识库的完整数据，包括视频、卡片、证据和主题关系。
          </p>
          <p className="muted">
            文件将保存为 <strong>{exportConfirm === "json" ? "JSON" : "Markdown"}</strong> 格式。
          </p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setExportConfirm(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void handleConfirmExport()}
              disabled={exporting}
            >
              {exporting ? "导出中" : "确认导出"}
            </button>
          </div>
        </div>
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

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }
}
