import { useEffect, useState } from "react";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

import { getCrossKbGraph } from "../api";
import { errorMessage } from "../lib/format";
import { ErrorBar } from "./Bars";
import { GraphCanvas, useCenteredGraphViewport } from "./GraphCanvas";
import { SkeletonBlock } from "./Skeleton";

interface CrossKbGraphProps {
  kbAId: string;
  kbBId: string;
  kbAName: string;
  kbBName: string;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
}

/**
 * 两库合并图谱。只有审核通过的候选才会以 CROSS_KB 虚线之外实线出现；
 * 待审核/已拒绝的候选不上图，避免把“还没决定的连接”显示成既有事实。
 */
export function CrossKbGraph({
  kbAId,
  kbBId,
  kbAName,
  kbBName,
  onNodeSelect,
  onEdgeSelect,
}: CrossKbGraphProps) {
  const [data, setData] = useState<GraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useCenteredGraphViewport(data);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    getCrossKbGraph(kbAId, kbBId, { types: "video,concept", limit: 80 })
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
  }, [kbAId, kbBId]);

  const crossEdges =
    data?.edges.filter((edge) => edge.type === "CROSS_KB") ?? [];

  return (
    <section aria-labelledby="cross-graph-title" style={{ marginTop: "1.5rem" }}>
      <div className="block-head">
        <h3 className="h3" id="cross-graph-title">
          两库合并图谱
        </h3>
        <span className="block-count">
          {crossEdges.length} 条已接受的跨库连接
        </span>
      </div>
      <p className="inline-note">
        《{kbAName}》与《{kbBName}》的视频和概念在同一张图里；
        只有你接受过的候选才会连成线，概念本身仍是各自的节点，没有被合并。
      </p>

      {error && <ErrorBar message={error} onDismiss={() => setError(null)} />}

      {loading && (
        <div className="graph-canvas" aria-busy="true">
          <SkeletonBlock className="sk-line is-lg" />
        </div>
      )}

      {!loading && data && data.nodes.length === 0 && (
        <p className="muted">两个库都还没有可展示的节点。</p>
      )}

      {!loading && data && data.nodes.length > 0 && (
        <div className="graph-canvas" ref={canvasRef}>
          <GraphCanvas
            data={data}
            onNodeSelect={onNodeSelect}
            onEdgeSelect={onEdgeSelect}
          />
        </div>
      )}

      {crossEdges.length === 0 && !loading && data && data.nodes.length > 0 && (
        <p className="inline-note">
          目前还没有接受过的跨库候选，所以图上只有两个库各自的连接。
          在上方候选里点「接受」后，这里会出现跨库连线。
        </p>
      )}
    </section>
  );
}