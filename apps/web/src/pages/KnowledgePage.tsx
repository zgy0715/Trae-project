import { useCallback, useEffect, useState, type FormEvent } from "react";

import type { KnowledgeBaseSummary } from "@knowflow/contracts";

import { createKnowledgeBase, listKnowledgeBases } from "../api";
import { ErrorBar } from "../components/Bars";
import { Dialog } from "../components/Dialog";
import { Reveal } from "../components/Reveal";
import { SkeletonBlock } from "../components/Skeleton";
import { errorMessage } from "../lib/format";
import { Link, navigate } from "../router";

export function KnowledgePage() {
  const [items, setItems] = useState<KnowledgeBaseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await listKnowledgeBases();
      setItems(data.items);
    } catch (caught) {
      setItems([]);
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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

  return (
    <div>
      <div className="page-head kb-page-head">
        <div>
          <h1 className="display">知识库</h1>
          <p className="page-sub">把相关视频收在一起，跨视频看概念，也能只针对这个范围提问。</p>
        </div>
        <button type="button" className="btn" onClick={openCreate}>
          新建知识库
        </button>
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {items === null && (
        <div className="kb-grid" aria-busy="true">
          {[0, 1, 2].map((index) => (
            <div className="kb-card skeleton-card" key={index}>
              <SkeletonBlock className="skeleton-line skeleton-line-lg" />
              <SkeletonBlock className="skeleton-line" />
              <SkeletonBlock className="skeleton-line skeleton-line-short" />
            </div>
          ))}
        </div>
      )}

      {items !== null && items.length === 0 && (
        <div className="empty-state">
          <h2>还没有知识库</h2>
          <p>创建一个知识库，把同一主题的视频和卡片收在一起，再按这个范围提问。</p>
          <button type="button" className="btn" onClick={openCreate}>
            新建第一个知识库
          </button>
        </div>
      )}

      {items !== null && items.length > 0 && (
        <div className="kb-grid">
          {items.map((kb, index) => (
            <Reveal key={kb.id} index={index} className="kb-card-shell">
              <Link to={`/knowledge/${kb.id}`} className="kb-card">
                <h2>{kb.name}</h2>
                <p className="kb-description">
                  {kb.description || "还没有描述。"}
                </p>
                <div className="kb-card-foot">
                  <span>
                    {kb.video_count} 个视频 · {kb.card_count} 张卡片
                  </span>
                  <span className="text-link">打开</span>
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} title="新建知识库" onClose={() => setDialogOpen(false)}>
        <form onSubmit={handleCreate}>
          <ErrorBar message={formError} onDismiss={() => setFormError(null)} />
          <label className="field">
            <span>名称</span>
            <input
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
              value={description}
              maxLength={500}
              onChange={(event) => setDescription(event.currentTarget.value)}
              placeholder="这个知识库收哪些课程？"
            />
          </label>
          <div className="dialog-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDialogOpen(false)}
            >
              取消
            </button>
            <button type="submit" className="btn" disabled={busy || !name.trim()}>
              {busy ? "正在创建" : "创建"}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
