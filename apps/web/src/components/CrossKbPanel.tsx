import { useCallback, useEffect, useState } from "react";

import type {
  CrossKbLink,
  CrossKbSide,
  CrossKbStatus,
  GraphEdge,
  GraphNode,
  KnowledgeBaseSummary,
} from "@knowflow/contracts";

import {
  createCrossKbCandidates,
  listCrossKbLinks,
  listKnowledgeBases,
  reviewCrossKbLink,
} from "../api";
import { CrossKbGraph } from "./CrossKbGraph";
import { QaPanel } from "./QaPanel";
import { errorMessage, formatRange } from "../lib/format";

const STATUS_LABELS: Record<CrossKbStatus, string> = {
  pending: "待审核",
  accepted: "已接受",
  rejected: "已拒绝",
  later: "稍后处理",
};

interface CrossKbPanelProps {
  kbId: string;
  kbName: string;
  onGraphNode?: (node: GraphNode) => void;
  onGraphEdge?: (edge: GraphEdge) => void;
}

function SideEvidence({ side }: { side: CrossKbSide }) {
  if (side.evidence.length === 0) {
    return <p className="inline-note">这一侧暂时没有可展示的字幕证据。</p>;
  }
  return (
    <ol className="stack" style={{ gap: "0.375rem" }}>
      {side.evidence.map((item) => (
        <li key={item.segment_id}>
          <p className="inline-note" style={{ margin: 0 }}>
            《{item.video_title}》P{item.part_key} ·{" "}
            {formatRange(item.start_seconds, item.end_seconds)}
          </p>
          <p style={{ margin: 0 }}>{item.text}</p>
        </li>
      ))}
    </ol>
  );
}

export function CrossKbPanel({
  kbId,
  kbName,
  onGraphNode,
  onGraphEdge,
}: CrossKbPanelProps) {
  const [others, setOthers] = useState<KnowledgeBaseSummary[]>([]);
  const [targetKbId, setTargetKbId] = useState("");
  const [links, setLinks] = useState<CrossKbLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showRejected, setShowRejected] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listKnowledgeBases()
      .then((result) => {
        if (!cancelled) {
          setOthers(result.items.filter((item) => item.id !== kbId));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOthers([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [kbId]);

  const load = useCallback(
    async (otherId: string) => {
      try {
        const result = await listCrossKbLinks(kbId, otherId);
        setLinks(result.items);
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [kbId],
  );

  useEffect(() => {
    if (targetKbId) {
      void load(targetKbId);
    } else {
      setLinks([]);
    }
  }, [targetKbId, load]);

  const handleGenerate = async () => {
    if (!targetKbId) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await createCrossKbCandidates(kbId, targetKbId);
      setLinks(data.items);
      setNotice(
        data.candidate_count === 0
          ? "两个知识库目前没有同名概念，所以没有候选。"
          : `生成 ${data.candidate_count} 条候选；接受只建立连接，不会合并概念。`,
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (link: CrossKbLink, status: CrossKbStatus) => {
    setReviewing(link.id);
    setError(null);
    try {
      const updated = await reviewCrossKbLink(link.id, status);
      setLinks((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(`已标记为「${STATUS_LABELS[status]}」。`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setReviewing(null);
    }
  };

  const targetName =
    others.find((item) => item.id === targetKbId)?.name ?? "另一个知识库";
  // 拒绝过的候选默认折叠，避免反复打扰；需要改判时可以展开。
  const rejected = links.filter((link) => link.status === "rejected");
  const visibleLinks = showRejected
    ? links
    : links.filter((link) => link.status !== "rejected");

  return (
    <section className="block" id="kb-cross">
      <div className="block-head">
        <h2 className="h2">跨库候选</h2>
        <span className="block-count">接受只连接，不合并</span>
      </div>

      {others.length === 0 ? (
        <p className="muted">
          只有一个知识库时无法生成跨库候选。先新建第二个知识库并加入视频。
        </p>
      ) : (
        <>
          <div className="row" style={{ alignItems: "flex-end", gap: "0.75rem" }}>
            <label className="field" style={{ flex: 1, maxWidth: "22rem" }}>
              <span>与哪个库比较</span>
              <select
                className="input"
                value={targetKbId}
                onChange={(event) => setTargetKbId(event.currentTarget.value)}
              >
                <option value="">选择另一个知识库</option>
                {others.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleGenerate()}
              disabled={busy || !targetKbId}
            >
              {busy ? "生成中" : "生成候选"}
            </button>
          </div>

          <p className="inline-note">
            只匹配规范化概念名完全相同的概念，且要求两侧都有真实字幕证据；
            不接受、不拒绝时状态保持「待审核」。拒绝后重新生成不会再次打扰。
          </p>

          {notice && (
            <p className="banner" role="status">
              <span className="banner-text">{notice}</span>
            </p>
          )}
          {error && (
            <p className="banner is-error" role="alert">
              <span className="banner-text">{error}</span>
            </p>
          )}

          {targetKbId && links.length === 0 && !busy && (
            <p className="muted">还没有候选。点「生成候选」比较这两个知识库。</p>
          )}

          {rejected.length > 0 && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setShowRejected((value) => !value)}
            >
              {showRejected
                ? `隐藏已拒绝（${rejected.length}）`
                : `显示已拒绝（${rejected.length}）`}
            </button>
          )}

          <div className="stack">
            {visibleLinks.map((link) => (
              <article className="block" key={link.id} style={{ margin: 0 }}>
                <div className="block-head">
                  <h3 className="h3">
                    「{link.left.concept_name}」· {link.left.kb_name} ↔{" "}
                    {link.right.kb_name}
                  </h3>
                  <span className="badge is-idle">{STATUS_LABELS[link.status]}</span>
                </div>
                <p className="inline-note">{link.reason}</p>

                <div
                  style={{
                    display: "grid",
                    gap: "1rem",
                    gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))",
                  }}
                >
                  <div>
                    <p className="metric-label">《{link.left.kb_name}》</p>
                    <SideEvidence side={link.left} />
                  </div>
                  <div>
                    <p className="metric-label">《{link.right.kb_name}》</p>
                    <SideEvidence side={link.right} />
                  </div>
                </div>

                <div className="row" style={{ gap: "0.5rem", marginTop: "0.75rem" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleReview(link, "accepted")}
                    disabled={reviewing === link.id || link.status === "accepted"}
                  >
                    接受
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleReview(link, "rejected")}
                    disabled={reviewing === link.id || link.status === "rejected"}
                  >
                    拒绝
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={() => void handleReview(link, "later")}
                    disabled={reviewing === link.id || link.status === "later"}
                  >
                    稍后处理
                  </button>
                </div>
              </article>
            ))}
          </div>

          </>
      )}

      {targetKbId && (
        <CrossKbGraph
          kbAId={kbId}
          kbBId={targetKbId}
          kbAName={kbName}
          kbBName={targetName}
          onNodeSelect={(node) => onGraphNode?.(node)}
          onEdgeSelect={(edge) => onGraphEdge?.(edge)}
        />
      )}

      {/* 双库问答与候选无关：没有同名概念时也要能问。 */}
      {targetKbId && (
        <div style={{ marginTop: "1.5rem" }}>
          <QaPanel
            scope={{ type: "kb_pair", ids: [kbId, targetKbId] }}
            title={`问《${kbName}》+《${targetName}》`}
            examples={[
              "这两个库里共同提到的概念，说法一致吗？",
              "两个库分别是怎么解释同一个概念的？",
              "哪一部分内容只在其中一个库里出现过？",
            ]}
            kbNames={{
              [kbId]: kbName,
              [targetKbId]: targetName,
            }}
          />
        </div>
      )}
    </section>
  );
}
