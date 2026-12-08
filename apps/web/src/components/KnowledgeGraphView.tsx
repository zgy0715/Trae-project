import { useEffect, useRef } from "react";

import {
  Graph,
  type EdgeData,
  type GraphData,
  type IElementEvent,
  type NodeData,
} from "@antv/g6";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

import { conceptRadius } from "./GraphPreview";

interface KnowledgeGraphViewProps {
  data: GraphResult;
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

function payloadOf(datum: NodeData): NodePayload {
  return datum.data as unknown as NodePayload;
}

export function KnowledgeGraphView({ data, onNodeSelect, onEdgeSelect }: KnowledgeGraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeHandlerRef = useRef(onNodeSelect);
  const edgeHandlerRef = useRef(onEdgeSelect);

  useEffect(() => {
    nodeHandlerRef.current = onNodeSelect;
    edgeHandlerRef.current = onEdgeSelect;
  }, [onNodeSelect, onEdgeSelect]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || data.nodes.length === 0) {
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
            ? [200, 56]
            : node.type === "concept"
              ? conceptRadius(node.card_count ?? 0)
              : 22,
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
          radius: (datum: NodeData) => (payloadOf(datum).nodeType === "video" ? 14 : 4),
          labelText: (datum) => payloadOf(datum).label,
          labelFill: (datum) =>
            payloadOf(datum).nodeType === "video" ? "#fdfcfa" : "#17161a",
          labelFontSize: (datum) => (payloadOf(datum).nodeType === "video" ? 15 : 14),
          labelPlacement: (datum) =>
            payloadOf(datum).nodeType === "video" ? "center" : "bottom",
          labelMaxWidth: 190,
          labelBackground: (datum) => payloadOf(datum).nodeType !== "video",
          labelBackgroundFill: "rgba(250, 249, 246, 0.94)",
          labelBackgroundRadius: 4,
          labelPadding: [2, 5],
          cursor: "pointer",
        },
      },
      edge: {
        style: {
          stroke: (datum) =>
            datum.data?.origin === "proposed" ? "#a1600a" : "rgba(23, 22, 26, 0.24)",
          lineWidth: (datum) => (datum.data?.origin === "proposed" ? 1.5 : 1),
          lineDash: (datum) => (datum.data?.origin === "proposed" ? [6, 6] : []),
          cursor: "pointer",
        },
      },
      // 确定性同心布局：视频按度数落在内圈，概念在外圈。零迭代，不再用 force 阻塞主线程。
      layout: {
        type: "concentric",
        preventOverlap: true,
        nodeSize: 96,
        spacing: 118,
        sortBy: "degree",
      },
      behaviors: ["zoom-canvas", "drag-canvas"],
      animation: false,
    });

    let disposed = false;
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

    if (import.meta.env.DEV) {
      (window as unknown as { __knowflowGraph?: Graph }).__knowflowGraph = graph;
    }
    void graph.render().then(() => {
      if (!disposed) {
        void graph.fitView({ when: "always" });
      }
    });
    const observer = new ResizeObserver(() => {
      if (!disposed) {
        graph.resize();
      }
    });
    observer.observe(container);

    return () => {
      disposed = true;
      observer.disconnect();
      graph.destroy();
      if (import.meta.env.DEV) {
        const hook = window as unknown as { __knowflowGraph?: Graph };
        if (hook.__knowflowGraph === graph) {
          delete hook.__knowflowGraph;
        }
      }
    };
  }, [data]);

  return <div className="graph-canvas graph-canvas-live" ref={containerRef} />;
}
