import { useEffect, useRef, useState } from "react";

import {
  Graph,
  type EdgeData,
  type GraphData,
  type IElementEvent,
  type NodeData,
} from "@antv/g6";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

import { getKnowledgeGraph } from "../api";
import { errorMessage } from "../lib/format";
import { ErrorBar } from "./Bars";
import { SkeletonBlock } from "./Skeleton";

interface KnowledgeGraphProps {
  kbId: string;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
}

interface NodePayload {
  nodeType: string;
  label: string;
  size: number | [number, number];
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function conceptSize(cardCount: number): number {
  if (cardCount >= 4) {
    return 60;
  }
  if (cardCount >= 2) {
    return 48;
  }
  return 36;
}

function payloadOf(datum: NodeData): NodePayload {
  return datum.data as unknown as NodePayload;
}

export function KnowledgeGraph({ kbId, onNodeSelect, onEdgeSelect }: KnowledgeGraphProps) {
  const [data, setData] = useState<GraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(60);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeHandlerRef = useRef(onNodeSelect);
  const edgeHandlerRef = useRef(onEdgeSelect);

  useEffect(() => {
    nodeHandlerRef.current = onNodeSelect;
    edgeHandlerRef.current = onEdgeSelect;
  }, [onNodeSelect, onEdgeSelect]);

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
    const container = containerRef.current;
    if (!container || !data || data.nodes.length === 0) {
      return;
    }
    const nodes: NodeData[] = data.nodes.map((node) => ({
      id: node.id,
      data: {
        nodeType: node.type,
        label:
          node.type === "video"
            ? truncate(node.label, 18)
            : node.type === "concept"
              ? truncate(node.label, 10)
              : "",
        size:
          node.type === "video"
            ? [180, 50]
            : node.type === "concept"
              ? conceptSize(node.card_count ?? 0)
              : 20,
      } satisfies NodePayload,
    }));
    const nodeIds = new Set(nodes.map((node) => node.id));
    const edges: EdgeData[] = data.edges
      .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
      .map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        data: { origin: edge.origin, edgeType: edge.type },
      }));
    const graphData: GraphData = { nodes, edges };

    const graph = new Graph({
      container,
      data: graphData,
      node: {
        type: (datum) => (payloadOf(datum).nodeType === "concept" ? "circle" : "rect"),
        style: {
          size: (datum) => payloadOf(datum).size,
          fill: (datum) => {
            const type = payloadOf(datum).nodeType;
            if (type === "video") {
              return "#17161a";
            }
            if (type === "concept") {
              return "rgba(15, 107, 88, 0.14)";
            }
            return "#ffffff";
          },
          stroke: (datum) => {
            const type = payloadOf(datum).nodeType;
            if (type === "video") {
              return "#17161a";
            }
            if (type === "concept") {
              return "#0f6b58";
            }
            return "rgba(23, 22, 26, 0.24)";
          },
          lineWidth: 1,
          radius: (datum: NodeData) =>
            payloadOf(datum).nodeType === "video" ? 14 : 4,
          labelText: (datum) => payloadOf(datum).label,
          labelFill: (datum) =>
            payloadOf(datum).nodeType === "video" ? "#fdfcfa" : "#17161a",
          labelFontSize: (datum) => (payloadOf(datum).nodeType === "video" ? 13 : 12),
          labelPlacement: (datum) =>
            payloadOf(datum).nodeType === "video" ? "center" : "bottom",
          labelMaxWidth: 170,
          cursor: "pointer",
        },
      },
      edge: {
        style: {
          stroke: (datum) =>
            datum.data?.origin === "proposed"
              ? "#a1600a"
              : "rgba(23, 22, 26, 0.24)",
          lineWidth: (datum) => (datum.data?.origin === "proposed" ? 1.5 : 1),
          lineDash: (datum) => (datum.data?.origin === "proposed" ? [6, 6] : []),
          cursor: "pointer",
        },
      },
      layout: {
        type: "force",
        preventOverlap: true,
        nodeSize: 72,
        linkDistance: 130,
      },
      behaviors: ["zoom-canvas"],
    });

    graph.on("node:click", (event: IElementEvent) => {
      const node = data.nodes.find((item) => item.id === String(event.target.id));
      if (node) {
        nodeHandlerRef.current(node);
      }
    });
    graph.on("edge:click", (event: IElementEvent) => {
      const edge = data.edges.find((item) => item.id === String(event.target.id));
      if (edge) {
        edgeHandlerRef.current(edge);
      }
    });
    graph.on("afterlayout", () => {
      if (!disposed) {
        void graph.fitView({ when: "always" });
      }
    });

    let disposed = false;
    let rendered = false;
    let panStart: { x: number; y: number } | null = null;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        return;
      }
      panStart = { x: event.clientX, y: event.clientY };
    };
    const handlePointerMove = (event: PointerEvent) => {
      if (!panStart) {
        return;
      }
      const dx = event.clientX - panStart.x;
      const dy = event.clientY - panStart.y;
      if (dx === 0 && dy === 0) {
        return;
      }
      panStart = { x: event.clientX, y: event.clientY };
      void graph.translateBy([dx, dy]);
    };
    const handlePointerUp = () => {
      panStart = null;
    };
    container.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    if (import.meta.env.DEV) {
      (window as unknown as { __knowflowGraph?: Graph }).__knowflowGraph = graph;
    }
    void graph.render().then(() => {
      if (!disposed) {
        rendered = true;
        void graph.fitView({ when: "always" });
      }
    });
    const observer = new ResizeObserver(() => {
      if (!disposed && rendered) {
        graph.resize();
      }
    });
    observer.observe(container);

    return () => {
      disposed = true;
      observer.disconnect();
      container.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      graph.destroy();
      if (import.meta.env.DEV) {
        const hook = window as unknown as { __knowflowGraph?: Graph };
        if (hook.__knowflowGraph === graph) {
          delete hook.__knowflowGraph;
        }
      }
    };
  }, [data]);

  const videoCount = data?.nodes.filter((node) => node.type === "video").length ?? 0;

  return (
    <section className="knowledge-graph" aria-labelledby="graph-title">
      <div className="graph-head">
        <h2 id="graph-title">知识图谱</h2>
        <div className="graph-actions">
          <label className="search-field graph-search">
            <span className="sr-only">搜索图谱节点</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="搜索视频或概念"
              autoComplete="off"
            />
          </label>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              setExpanded((value) => !value);
              setLimit(60);
            }}
          >
            {expanded ? "收起卡片" : "展开卡片"}
          </button>
        </div>
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {loading && (
        <div className="graph-canvas graph-loading" aria-busy="true">
          <SkeletonBlock className="skeleton-line skeleton-line-title" />
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
        </div>
      )}

      {!loading && data && data.nodes.length === 0 && (
        <div className="graph-empty">
          {query ? "没有匹配的节点。" : "这个知识库还没有视频，加入视频后图谱会在这里出现。"}
        </div>
      )}

      {!loading && data && data.nodes.length > 0 && (
        <>
          <div className="graph-canvas" ref={containerRef} />
          <div className="graph-legend">
            <span><i className="legend-mark legend-video" />视频</span>
            <span><i className="legend-mark legend-concept" />概念</span>
            <span><i className="legend-mark legend-card" />卡片</span>
            <span><i className="legend-line legend-solid" />确定性关系</span>
            <span><i className="legend-line legend-dashed" />AI 提议</span>
          </div>
          {videoCount === 1 && (
            <p className="graph-hint">只有一个视频；加入更多视频后，同一概念会在这里聚合。</p>
          )}
          {data.truncated && (
            <div className="graph-truncated">
              <span>仅展示前 {data.limit} 个节点。</span>
              {limit < 200 ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setLimit((value) => Math.min(value + 60, 200))}
                >
                  显示更多
                </button>
              ) : (
                <span>已达到 200 个节点上限，请用搜索缩小范围。</span>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
