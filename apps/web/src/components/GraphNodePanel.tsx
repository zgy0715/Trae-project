import { useEffect, useState } from "react";

import type { GraphNode, LearningCard } from "@knowflow/contracts";

import { getCardEvidence, type CardEvidenceSnapshot } from "../api";
import { formatRange } from "../lib/format";
import { ExternalIcon } from "./icons";
import { Link } from "../router";

const CARD_TYPE_LABELS: Record<LearningCard["type"], string> = {
  fact: "事实",
  concept: "概念",
  method: "方法",
  pitfall: "易错",
  highlight: "亮点",
  quote: "原话",
  opinion: "观点",
  context: "背景",
};

const NODE_TYPE_LABELS: Record<GraphNode["type"], string> = {
  video: "视频",
  concept: "概念",
  card: "要点卡片",
};

interface GraphNodePanelProps {
  node: GraphNode;
  onClose: () => void;
  onShowEvidence: (cardId: string) => void;
}

function nodeSummary(node: GraphNode): string {
  if (node.type === "concept") {
    return `${node.card_count ?? 0} 张卡片 · 出现在 ${node.video_count ?? 1} 个视频`;
  }
  return `${node.card_count ?? 0} 张卡片 · ${node.evidence_count} 条字幕证据`;
}

/** 图谱节点面板：节点概况 + 代表卡片，卡片可回到视频时间或打开证据抽屉。 */
export function GraphNodePanel({
  node,
  onClose,
  onShowEvidence,
}: GraphNodePanelProps) {
  const [cards, setCards] = useState<CardEvidenceSnapshot[] | null>(null);

  useEffect(() => {
    let alive = true;
    setCards(null);
    const ids = node.evidence_card_ids.slice(0, 4);
    if (ids.length === 0) {
      setCards([]);
      return () => {
        alive = false;
      };
    }
    void Promise.all(ids.map((id) => getCardEvidence(id).catch(() => null)))
      .then((results) => {
        if (alive) {
          setCards(results.filter((item): item is CardEvidenceSnapshot => item !== null));
        }
      })
      .catch(() => {
        if (alive) {
          setCards([]);
        }
      });
    return () => {
      alive = false;
    };
  }, [node.id, node.evidence_card_ids]);

  return (
    <aside className="graph-panel" aria-label={`${NODE_TYPE_LABELS[node.type]}详情`}>
      <header className="graph-panel-head">
        <span className={`graph-panel-type is-${node.type}`}>
          {NODE_TYPE_LABELS[node.type]}
        </span>
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="关闭节点面板" onClick={onClose}>
          ×
        </button>
      </header>
      <h3 className="graph-panel-title">{node.label}</h3>
      <p className="inline-note">{nodeSummary(node)}</p>

      <div className="graph-panel-actions">
        {node.video_id && (
          <Link className="btn btn-ghost btn-sm" to={`/videos/${node.video_id}`}>
            打开视频
          </Link>
        )}
        {node.evidence_card_ids.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const firstCardId = node.evidence_card_ids[0];
              if (firstCardId) {
                onShowEvidence(firstCardId);
              }
            }}
          >
            查看全部证据
          </button>
        )}
      </div>

      <div className="graph-panel-section">
        <div className="graph-panel-section-head">
          <span>代表卡片</span>
          <span className="mono">{node.evidence_card_ids.length}</span>
        </div>
        {cards === null && <p className="inline-note">正在读取卡片…</p>}
        {cards !== null && cards.length === 0 && (
          <p className="inline-note">这个节点还没有可展示的卡片证据。</p>
        )}
        {cards !== null && cards.length > 0 && (
          <ol className="graph-panel-cards">
            {cards.map(({ card, video }, index) => {
              const first = card.evidence[0];
              return (
                <li key={card.id} className="graph-panel-card">
                  <div className="graph-panel-card-head">
                    <span className={`card-type is-${card.type}`}>
                      {CARD_TYPE_LABELS[card.type]}
                    </span>
                    <span className="mono muted">#{index + 1}</span>
                    <span className="spacer" />
                    {first && (
                      <span className="mono muted">
                        {formatRange(first.start_seconds, first.end_seconds)}
                      </span>
                    )}
                  </div>
                  <p className="graph-panel-card-title">
                    {card.user_title ?? card.title}
                  </p>
                  <p className="graph-panel-card-text">
                    {card.user_explanation ?? card.explanation}
                  </p>
                  <div className="graph-panel-card-foot">
                    {first && (
                      <Link
                        className="evidence-chip"
                        to={`/videos/${video.id}?t=${Math.floor(first.start_seconds)}`}
                      >
                        <ExternalIcon />
                        回到视频
                      </Link>
                    )}
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={() => onShowEvidence(card.id)}
                    >
                      查看证据
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <p className="graph-panel-note">
        节点来自已发布分析；关系与卡片都保留字幕证据，不包含推测的内容。
      </p>
    </aside>
  );
}