import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import type { KnowledgeBaseSummary } from "@knowflow/contracts";

import {
  createKnowledgeBase,
  deleteKnowledgeBase,
  listKnowledgeBases,
  updateKnowledgeBase,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { Dialog } from "../components/Dialog";
import { PlusIcon } from "../components/icons";
import { BentoGridSkeleton } from "../components/Skeleton";
import { coverStyle } from "../lib/cover";
import { errorMessage } from "../lib/format";
import { Link, navigate } from "../router";

interface TileProps {
  kb: KnowledgeBaseSummary;
  hero: boolean;
  wide: boolean;
  solo: boolean;
  menuOpen: boolean;
  busy: boolean;
  onMenu: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

function KnowledgeTile({
  kb,
  hero,
  wide,
  solo,
  menuOpen,
  busy,
  onMenu,
  onArchive,
  onRestore,
  onDelete,
}: TileProps) {
  const archived = Boolean(kb.archived_at);
  const className = [
    "bento-card",
    hero ? "is-hero" : "",
    wide ? "is-wide" : "",
    solo ? "is-solo" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const itemClass = [
    "bento-item",
    hero ? "is-hero" : "",
    wide ? "is-wide" : "",
    solo ? "is-solo" : "",
    archived ? "is-archived" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={itemClass}>
      <Link className={className} to={`/knowledge/${kb.id}`} style={coverStyle(kb.id)}>
        <span className="bento-count" aria-hidden="true">
          {kb.card_count}
        </span>
        <div className="bento-body">
          <h2 className="bento-name">{kb.name}</h2>
          <p className="bento-desc">{kb.description || "还没有描述。"}</p>
        </div>
        <div className="bento-meta">
          {archived && <span className="bento-archived">已归档</span>}
          <span>
            <b>{kb.video_count}</b> 个视频
          </span>
          <span>
            <b>{kb.card_count}</b> 张卡片
          </span>
          <span className="bento-open">打开 →</span>
        </div>
      </Link>
      <div
        className="bento-actions"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="bento-menu-btn"
          aria-label={`${kb.name} 的操作`}
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.stopPropagation();
            onMenu();
          }}
          disabled={busy}
        >
          ⋯
        </button>
        {menuOpen && (
          <div className="bento-menu" role="menu">
            {archived ? (
              <button type="button" role="menuitem" onClick={onRestore} disabled={busy}>
                恢复使用
              </button>
            ) : (
              <button type="button" role="menuitem" onClick={onArchive} disabled={busy}>
                归档
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={onDelete}
              disabled={busy}
            >
              删除…
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function KnowledgePage() {
  const [items, setItems] = useState<KnowledgeBaseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [view, setView] = useState<"active" | "archived">("active");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBaseSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await listKnowledgeBases(undefined, "all");
      setItems(data.items);
    } catch (caught) {
      setItems([]);
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!menuId) {
      return;
    }
    const close = (event: MouseEvent) => {
      const target = event.target as Element | null;
      // 触发按钮/菜单内部的点击不关闭；也避免同一次点击冒泡到 window 后
      // 立刻把刚打开的菜单关掉。
      if (target?.closest(".bento-actions")) {
        return;
      }
      setMenuId(null);
    };
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuId]);

  const openCreate = () => {
    setName("");
    setDescription("");
    setFormError(null);
    setDialogOpen(true);
  };

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) {
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const kb = await createKnowledgeBase({
        name: name.trim(),
        description: description.trim() || null,
      });
      setDialogOpen(false);
      navigate(`/knowledge/${kb.id}`);
    } catch (caught) {
      setFormError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const setArchived = async (kb: KnowledgeBaseSummary, archived: boolean) => {
    setBusyId(kb.id);
    setActionError(null);
    try {
      await updateKnowledgeBase(kb.id, { archived });
      setMenuId(null);
      setNotice(
        archived
          ? `已归档「${kb.name}」；视频、卡片和对话都还在。`
          : `已恢复「${kb.name}」。`,
      );
      await load();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleteBusy(true);
    setActionError(null);
    try {
      await deleteKnowledgeBase(deleteTarget.id);
      setNotice(`已删除「${deleteTarget.name}」；视频、卡片和对话没有被删除。`);
      setDeleteTarget(null);
      await load();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setDeleteBusy(false);
    }
  };

  const all = items ?? [];
  const active = useMemo(
    () => all.filter((kb) => kb.archived_at === null),
    [all],
  );
  const archived = useMemo(
    () => all.filter((kb) => kb.archived_at !== null),
    [all],
  );
  const visible = useMemo(() => {
    const source = view === "active" ? active : archived;
    return [...source].sort((left, right) =>
      right.updated_at.localeCompare(left.updated_at),
    );
  }, [view, active, archived]);
  const totalVideos = active.reduce((sum, kb) => sum + kb.video_count, 0);
  const totalCards = active.reduce((sum, kb) => sum + kb.card_count, 0);

  return (
    <div>
      <header className="page-head">
        <div className="page-head-row">
          <h1 className="h1">知识库</h1>
          <button type="button" className="btn" onClick={openCreate}>
            <PlusIcon />
            新建知识库
          </button>
        </div>
        <p className="lede">
          把相关视频收在一起，跨视频看概念，也能只针对这个范围提问。不用的库可以归档，归档不会删除任何内容。
        </p>
        <div className="page-head-row" style={{ marginTop: "0.75rem" }}>
          <div className="segmented" role="tablist" aria-label="知识库状态">
            <button
              type="button"
              role="tab"
              aria-selected={view === "active"}
              className={view === "active" ? "is-active" : undefined}
              onClick={() => setView("active")}
            >
              使用中 <span className="seg-count">{active.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "archived"}
              className={view === "archived" ? "is-active" : undefined}
              onClick={() => setView("archived")}
            >
              已归档 <span className="seg-count">{archived.length}</span>
            </button>
          </div>
        </div>
      </header>

      {items !== null && view === "active" && active.length > 0 && (
        <p className="stat-strip" aria-label="知识库概览">
          <span>
            <b>{active.length}</b> 个知识库
          </span>
          <span>
            <b>{totalVideos}</b> 个视频
          </span>
          <span>
            <b>{totalCards}</b> 张卡片
          </span>
        </p>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <ErrorBar message={actionError} onDismiss={() => setActionError(null)} />
      <NoticeBar message={notice} onDismiss={() => setNotice(null)} />

      {items === null && <BentoGridSkeleton />}

      {items !== null && visible.length === 0 && (
        <div className="empty">
          <h2>{view === "archived" ? "没有已归档的知识库" : "还没有知识库"}</h2>
          <p>
            {view === "archived"
              ? "在知识库卡片的菜单里点「归档」，它会出现在这里；随时可以恢复。"
              : "创建一个知识库，把同一主题的视频和卡片收在一起，再按这个范围提问。"}
          </p>
          {view === "active" && (
            <button type="button" className="btn" onClick={openCreate}>
              新建第一个知识库
            </button>
          )}
        </div>
      )}

      {items !== null && visible.length > 0 && (
        <div className="bento">
          {visible.map((kb, index) => (
            <KnowledgeTile
              key={kb.id}
              kb={kb}
              hero={index === 0 && view === "active"}
              wide={index > 0 && index % 5 === 3}
              solo={visible.length === 1 && index === 0}
              menuOpen={menuId === kb.id}
              busy={busyId === kb.id}
              onMenu={() => setMenuId((current) => (current === kb.id ? null : kb.id))}
              onArchive={() => void setArchived(kb, true)}
              onRestore={() => void setArchived(kb, false)}
              onDelete={() => {
                setMenuId(null);
                setActionError(null);
                setDeleteTarget(kb);
              }}
            />
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} title="新建知识库" onClose={() => setDialogOpen(false)}>
        <form className="stack" onSubmit={handleCreate}>
          <ErrorBar message={formError} onDismiss={() => setFormError(null)} />
          <label className="field">
            <span>名称</span>
            <input
              className="input"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder="例如：计算机网络"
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
              placeholder="这个知识库收哪些视频？"
            />
          </label>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-ghost" onClick={() => setDialogOpen(false)}>
              取消
            </button>
            <button type="submit" className="btn" disabled={busy || !name.trim()}>
              {busy ? "正在创建" : "创建"}
            </button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        title="删除知识库"
        onClose={() => setDeleteTarget(null)}
      >
        <p className="delete-warning">
          删除「{deleteTarget?.name}」后，它与视频的归属关系会消失；视频、字幕、解析结果、
          卡片和对话都不会被删除。
        </p>
        <ErrorBar message={actionError} onDismiss={() => setActionError(null)} />
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setDeleteTarget(null)}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => void handleDelete()}
            disabled={deleteBusy}
          >
            {deleteBusy ? "正在删除" : "确认删除"}
          </button>
        </div>
      </Dialog>
    </div>
  );
}