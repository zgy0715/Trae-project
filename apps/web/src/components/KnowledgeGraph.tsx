import { useEffect, useState } from "react";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

import { getKnowledgeGraph } from "../api";
import { errorMessage } from "../lib/format";
import { ErrorBar } from "./Bars";
import { GraphCanvas, useCenteredGraphViewport } from "./GraphCanvas";
import { SearchIcon } from "./icons";
import { SkeletonBlock } from "./Skeleton";

interface KnowledgeGraphProps {
  kbId: string;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
}

export function KnowledgeGraph({ kbId, onNodeSelect, onEdgeSelect }: KnowledgeGraphProps) {
  const [data, setData] = useState<GraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(60);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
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

  const videoCount = data?.nodes.filter((node) => node.type === "video").length ?? 0;

  return (
    <section className="graph-shell" aria-labelledby="graph-title">
      <div className="graph-toolbar">
        <h2 className="h2" id="graph-title">
          概念图谱
        </h2>
        <span className="spacer" />
        <label className="search" style={{ width: "min(16rem, 100%)" }}>
          <SearchIcon />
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

      {!loading && data && data.nodes.length > 0 && (
        <>
          <div className="graph-canvas" ref={canvasRef}>
            <GraphCanvas data={data} onNodeSelect={onNodeSelect} onEdgeSelect={onEdgeSelect} />
          </div>
          <div className="graph-toolbar" style={{ borderTop: "1px solid var(--line)", borderBottom: 0 }}>
            <span className="inline-note">
              点节点或连线查看它背后的卡片证据。
              {videoCount === 1 ? " 现在只有一个视频，加入更多视频后同一概念会在这里聚合。" : ""}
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
