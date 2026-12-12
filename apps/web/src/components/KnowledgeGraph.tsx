import { useEffect, useState } from "react";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

import { getKnowledgeGraph } from "../api";
import { errorMessage } from "../lib/format";
import { ErrorBar } from "./Bars";
import { GraphCanvas, useCenteredGraphViewport } from "./GraphCanvas";
import { GraphNodePanel } from "./GraphNodePanel";
import { SearchIcon } from "./icons";
import { SkeletonBlock } from "./Skeleton";

interface KnowledgeGraphProps {
  kbId: string;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
  onCardEvidence?: (cardId: string) => void;
}

export function KnowledgeGraph({
  kbId,
  onNodeSelect,
  onEdgeSelect,
  onCardEvidence,
}: KnowledgeGraphProps) {
  const [data, setData] = useState<GraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [singleExpanded, setSingleExpanded] = useState(false);
  const [limit, setLimit] = useState(60);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const canvasRef = useCenteredGraphViewport(data);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    getKnowledgeGraph(kbId, {
      types: expanded ? "video,concept,card" : "video,concept",
      q: debouncedQuery || undefined,
      limit,
    })
      .then((result) => {
        if (active) {
          setData(result);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setData(null);
          setError(errorMessage(caught));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [kbId, expanded, debouncedQuery, limit]);

  useEffect(() => {
    setSelected((current) =>
      current && data?.nodes.some((node) => node.id === current.id) ? current : null,
    );
  }, [data]);

  // 手机上节点面板在画布下方；选中后把它带到视口里，避免“点了没反应”。
  useEffect(() => {
    if (!selected || !window.matchMedia("(max-width: 68rem)").matches) {
      return;
    }
    window.requestAnimationFrame(() => {
      document
        .querySelector(".graph-panel")
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, [selected]);

  const videoCount = data?.nodes.filter((node) => node.type === "video").length ?? 0;
  const conceptNodes = data?.nodes.filter((node) => node.type === "concept") ?? [];
  const hasCrossVideoConcept = conceptNodes.some((node) => (node.video_count ?? 0) > 1);
  // 单视频时图谱只是把卡片重画一遍；默认收起，等第二个视频带来跨视频主题。
  const collapsedSingle =
    !loading &&
    data !== null &&
    data.nodes.length > 0 &&
    videoCount <= 1 &&
    !hasCrossVideoConcept &&
    !singleExpanded &&
    !expanded &&
    !query.trim();

  return (
    <section className="graph-shell" aria-labelledby="graph-title">
      <div className="graph-toolbar">
        <h2 className="h2" id="graph-title">
          主题图谱
        </h2>
        <span className="spacer" />
        <label className="search" style={{ width: "min(16rem, 100%)" }}>
          <SearchIcon />
          <span className="sr-only">搜索图谱节点</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="搜索视频或主题"
            autoComplete="off"
          />
        </label>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setExpanded((value) => !value);
            setLimit(60);
          }}
        >
          {expanded ? "收起卡片" : "展开卡片"}
        </button>
      </div>

      {error && (
        <div style={{ padding: "0 1rem" }}>
          <ErrorBar message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {loading && (
        <div className="graph-canvas" aria-busy="true">
          <SkeletonBlock className="sk-line is-lg" />
          <SkeletonBlock className="sk-line is-sm" />
        </div>
      )}

      {!loading && data && data.nodes.length === 0 && (
        <div className="graph-canvas">
          <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>
            {query ? "没有匹配的节点。" : "这个知识库还没有视频，加入视频后图谱会在这里出现。"}
          </p>
        </div>
      )}

      {collapsedSingle && (
        <div className="graph-collapsed">
          <p>
            这个知识库目前只有 1 个视频。再加入一个视频后，跨视频共享的主题会在这里聚合。
          </p>
          {conceptNodes.length > 0 && (
            <div className="graph-collapsed-topics">
              {conceptNodes.slice(0, 8).map((node) => (
                <span key={node.id} className="tag">
                  {node.label}
                </span>
              ))}
            </div>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setSingleExpanded(true)}
          >
            展开关系图
          </button>
        </div>
      )}

      {!loading && data && data.nodes.length > 0 && !collapsedSingle && (
        <>
          <div className="graph-legend" aria-label="图谱图例">
            <span className="graph-legend-item">
              <i className="graph-legend-node is-video" /> 视频
            </span>
            <span className="graph-legend-item">
              <i className="graph-legend-node is-concept" /> 主题
            </span>
            <span className="graph-legend-item">
              <i className="graph-legend-node is-card" /> 要点卡片
            </span>
            <span className="graph-legend-spacer" />
            <span className="graph-legend-item">
              <i className="graph-legend-line is-solid" /> 提到 / 证据
            </span>
            <span className="graph-legend-item">
              <i className="graph-legend-line is-dashed" /> 相关
            </span>
          </div>
          <div className={`graph-stage${selected ? " has-panel" : ""}`}>
            <div className="graph-canvas" ref={canvasRef}>
              <GraphCanvas
                data={data}
                onNodeSelect={(node) => setSelected(node)}
                onEdgeSelect={onEdgeSelect}
                selectedId={selected?.id}
              />
            </div>
            {selected && (
              <GraphNodePanel
                node={selected}
                onClose={() => setSelected(null)}
                onShowEvidence={(cardId) => {
                  if (onCardEvidence) {
                    onCardEvidence(cardId);
                  } else {
                    onNodeSelect(selected);
                  }
                }}
              />
            )}
          </div>
          <div className="graph-toolbar" style={{ borderTop: "1px solid var(--line)", borderBottom: 0 }}>
            <span className="inline-note">
              点节点查看卡片证据；悬停节点可聚焦一跳关系。
              {videoCount === 1 ? " 现在只有一个视频，加入更多视频后同一主题会在这里聚合。" : ""}
            </span>
            <span className="spacer" />
            {data.truncated && (
              <>
                <span className="inline-note">仅展示前 {data.limit} 个节点。</span>
                {limit < 200 ? (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={() => setLimit((value) => Math.min(value + 60, 200))}
                  >
                    显示更多
                  </button>
                ) : (
                  <span className="inline-note">已达 200 个节点上限，请用搜索缩小范围。</span>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
