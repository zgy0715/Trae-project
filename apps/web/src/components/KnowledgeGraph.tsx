import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

import { getKnowledgeGraph } from "../api";
import { errorMessage } from "../lib/format";
import { ErrorBar } from "./Bars";
import { GraphPreview } from "./GraphPreview";
import { SkeletonBlock } from "./Skeleton";

interface KnowledgeGraphProps {
  kbId: string;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
}

type LiveCanvasProps = {
  data: GraphResult;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
};

/**
 * 首屏只渲染确定性的 SVG 概览（零依赖、无 canvas），
 * G6 交互画布在空闲时按需加载，避免让 1.4 MB 的图引擎卡住整页切换。
 */
export function KnowledgeGraph({ kbId, onNodeSelect, onEdgeSelect }: KnowledgeGraphProps) {
  const [data, setData] = useState<GraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(60);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [LiveCanvas, setLiveCanvas] = useState<ComponentType<LiveCanvasProps> | null>(null);
  const nodeHandlerRef = useRef(onNodeSelect);
  const edgeHandlerRef = useRef(onEdgeSelect);
  const loadingRef = useRef(false);
  const previewRef = useRef<HTMLDivElement | null>(null);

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

  const loadCanvas = useCallback(() => {
    if (loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    void import("./KnowledgeGraphView")
      .then((module) => setLiveCanvas(() => module.KnowledgeGraphView))
      .catch(() => {
        loadingRef.current = false;
      });
  }, []);

  useEffect(() => {
    if (!data || data.nodes.length === 0 || LiveCanvas) {
      return;
    }
    if (expanded || debouncedQuery) {
      loadCanvas();
      return;
    }
    const preview = previewRef.current;
    let observer: IntersectionObserver | null = null;
    if (preview) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            loadCanvas();
          }
        },
        { threshold: 0.12 },
      );
      observer.observe(preview);
    }
    // 兜底：即便用户没滚到图谱区，也在 6 秒后把交互画布悄悄载入。
    const timer = window.setTimeout(() => loadCanvas(), 6000);
    return () => {
      observer?.disconnect();
      window.clearTimeout(timer);
    };
  }, [data, expanded, debouncedQuery, LiveCanvas, loadCanvas]);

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
          {LiveCanvas ? (
            <LiveCanvas
              data={data}
              onNodeSelect={(node) => nodeHandlerRef.current(node)}
              onEdgeSelect={(edge) => edgeHandlerRef.current(edge)}
            />
          ) : (
            <div
              className="graph-canvas graph-canvas-preview"
              ref={previewRef}
              onClick={() => loadCanvas()}
            >
              <GraphPreview
                nodes={data.nodes}
                edges={data.edges}
                onNodeSelect={(node) => nodeHandlerRef.current(node)}
              />
            </div>
          )}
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
