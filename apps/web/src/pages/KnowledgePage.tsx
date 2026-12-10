import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import type { KnowledgeBaseSummary } from "@knowflow/contracts";

import { createKnowledgeBase, listKnowledgeBases } from "../api";
import { ErrorBar } from "../components/Bars";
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
}

function KnowledgeTile({ kb, hero, wide, solo }: TileProps) {
  const className = [
    "bento-card",
    hero ? "is-hero" : "",
    wide ? "is-wide" : "",
    solo ? "is-solo" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Link className={className} to={`/knowledge/${kb.id}`} style={coverStyle(kb.id)}>
      <span className="bento-count" aria-hidden="true">
        {kb.card_count}
      </span>
      <div className="bento-body">
        <h2 className="bento-name">{kb.name}</h2>
        <p className="bento-desc">{kb.description || "还没有描述。"}</p>
      </div>
      <div className="bento-meta">
        <span>
          <b>{kb.video_count}</b> 个视频
        </span>
        <span>
          <b>{kb.card_count}</b> 张卡片
        </span>
        <span className="bento-open">打开 →</span>
      </div>
    </Link>
  );
}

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

  const list = items ?? [];
  const sorted = useMemo(
    () => [...list].sort((left, right) => right.updated_at.localeCompare(left.updated_at)),
    [list],
  );
  const totalVideos = list.reduce((sum, kb) => sum + kb.video_count, 0);
  const totalCards = list.reduce((sum, kb) => sum + kb.card_count, 0);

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
          把相关视频收在一起，跨视频看概念，也能只针对这个范围提问。
        </p>
      </header>

      {items !== null && list.length > 0 && (
        <p className="stat-strip" aria-label="知识库概览">
          <span>
            <b>{list.length}</b> 个知识库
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

      {items === null && <BentoGridSkeleton />}

      {items !== null && list.length === 0 && (
        <div className="empty">
          <h2>还没有知识库</h2>
          <p>创建一个知识库，把同一主题的视频和卡片收在一起，再按这个范围提问。</p>
          <button type="button" className="btn" onClick={openCreate}>
            新建第一个知识库
          </button>
        </div>
      )}

      {items !== null && sorted.length > 0 && (
        <div className="bento">
          {sorted.map((kb, index) => (
            <KnowledgeTile
              key={kb.id}
              kb={kb}
              hero={index === 0}
              wide={index > 0 && index % 5 === 3}
              solo={sorted.length === 1 && index === 0}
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
    </div>
  );
}
