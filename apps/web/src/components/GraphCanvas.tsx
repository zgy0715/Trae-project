import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

const MIN_W = 720;
const MAX_W = 1040;
const PAD = 16;
const GAP_X = 10;
const GAP_Y = 14;
const BAND_LABEL = 28;
const BAND_GAP = 18;
const MAX_CARDS = 24;

type Layer = 0 | 1 | 2;

const LAYER_OF: Record<GraphNode["type"], Layer> = {
  video: 0,
  concept: 1,
  card: 2,
};

const DIMENSIONS: Record<GraphNode["type"], { w: number; h: number }> = {
  video: { w: 216, h: 72 },
  concept: { w: 150, h: 72 },
  card: { w: 146, h: 66 },
};

const TYPE_LABEL: Record<GraphNode["type"], string> = {
  video: "视频",
  concept: "概念",
  card: "要点",
};

const EDGE_LABEL: Record<GraphEdge["type"], string> = {
  MENTIONS: "提到",
  EVIDENCED_BY: "证据",
  RELATED_TO: "相关",
  SHARED_CONCEPT: "共享",
  CROSS_KB: "跨库",
};

const EDGE_COLOR: Record<GraphEdge["type"], string> = {
  MENTIONS: "var(--accent)",
  EVIDENCED_BY: "var(--muted)",
  RELATED_TO: "var(--warn)",
  SHARED_CONCEPT: "var(--info)",
  CROSS_KB: "var(--ok)",
};

const EDGE_DASH: Partial<Record<GraphEdge["type"], string>> = {
  RELATED_TO: "6 5",
  SHARED_CONCEPT: "3 5",
};

interface Box {
  node: GraphNode;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Band {
  type: GraphNode["type"];
  label: string;
  top: number;
  height: number;
}

interface Placed {
  boxes: Box[];
  height: number;
}

function perRowFor(type: GraphNode["type"], width: number): number {
  const { w } = DIMENSIONS[type];
  return Math.max(1, Math.floor((width - PAD * 2 + GAP_X) / (w + GAP_X)));
}

function place(
  nodes: GraphNode[],
  type: GraphNode["type"],
  top: number,
  width: number,
): Placed {
  const { w, h } = DIMENSIONS[type];
  const perRow = perRowFor(type, width);
  const rows = Math.max(1, Math.ceil(nodes.length / perRow));
  const boxes: Box[] = nodes.map((node, index) => {
    const row = Math.floor(index / perRow);
    const items = Math.min(perRow, nodes.length - row * perRow);
    const rowWidth = items * w + (items - 1) * GAP_X;
    const startLeft = (width - rowWidth) / 2;
    const column = index % perRow;
    return {
      node,
      left: startLeft + column * (w + GAP_X),
      top: top + BAND_LABEL + row * (h + GAP_Y),
      width: w,
      height: h,
    };
  });
  return {
    boxes,
    height: BAND_LABEL + rows * h + (rows - 1) * GAP_Y + 10,
  };
}

function centerOf(box: Box): { x: number; y: number } {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function barycenter(
  nodeId: string,
  edges: GraphEdge[],
  anchors: Map<string, number>,
  sourceTypes: string[],
): number {
  const values: number[] = [];
  for (const edge of edges) {
    if (edge.target === nodeId && sourceTypes.some((prefix) => edge.source.startsWith(`${prefix}:`))) {
      const value = anchors.get(edge.source);
      if (value !== undefined) {
        values.push(value);
      }
    }
    if (edge.source === nodeId && sourceTypes.some((prefix) => edge.target.startsWith(`${prefix}:`))) {
      const value = anchors.get(edge.target);
      if (value !== undefined) {
        values.push(value);
      }
    }
  }
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : Number.MAX_SAFE_INTEGER;
}

function layout(data: GraphResult, width: number): {
  boxes: Box[];
  bands: Band[];
  height: number;
  hiddenCards: number;
} {
  const videos = data.nodes.filter((node) => node.type === "video");
  const concepts = data.nodes.filter((node) => node.type === "concept");
  const allCards = data.nodes.filter((node) => node.type === "card");
  const cards = allCards.slice(0, MAX_CARDS);

  const bands: Band[] = [];
  let top = PAD;

  const videoPlaced = place(videos, "video", top, width);
  if (videos.length > 0) {
    bands.push({ type: "video", label: "视频", top, height: videoPlaced.height });
    top += videoPlaced.height + BAND_GAP;
  }
  const videoCenters = new Map(
    videoPlaced.boxes.map((box) => [box.node.id, centerOf(box).x]),
  );

  const orderedConcepts = [...concepts].sort((left, right) => {
    const diff =
      barycenter(left.id, data.edges, videoCenters, ["video"]) -
      barycenter(right.id, data.edges, videoCenters, ["video"]);
    return diff === 0 ? left.label.localeCompare(right.label, "zh") : diff;
  });
  const conceptPlaced = place(orderedConcepts, "concept", top, width);
  if (concepts.length > 0) {
    bands.push({ type: "concept", label: "概念", top, height: conceptPlaced.height });
    top += conceptPlaced.height + BAND_GAP;
  }
  const conceptCenters = new Map(
    conceptPlaced.boxes.map((box) => [box.node.id, centerOf(box).x]),
  );

  const orderedCards = [...cards].sort((left, right) => {
    const leftVideo = left.video_id ? videoCenters.get(`video:${left.video_id}`) : undefined;
    const rightVideo = right.video_id ? videoCenters.get(`video:${right.video_id}`) : undefined;
    if (leftVideo !== undefined || rightVideo !== undefined) {
      return (leftVideo ?? Number.MAX_SAFE_INTEGER) - (rightVideo ?? Number.MAX_SAFE_INTEGER);
    }
    const diff =
      barycenter(left.id, data.edges, conceptCenters, ["concept"]) -
      barycenter(right.id, data.edges, conceptCenters, ["concept"]);
    return diff === 0 ? left.label.localeCompare(right.label, "zh") : diff;
  });
  const cardPlaced = place(orderedCards, "card", top, width);
  if (cards.length > 0) {
    bands.push({ type: "card", label: `要点卡片 · 前 ${cards.length} 张`, top, height: cardPlaced.height });
    top += cardPlaced.height + BAND_GAP;
  }

  return {
    boxes: [...videoPlaced.boxes, ...conceptPlaced.boxes, ...cardPlaced.boxes],
    bands,
    height: Math.max(top + PAD - BAND_GAP, 360),
    hiddenCards: allCards.length - cards.length,
  };
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

interface EdgeGeometry {
  d: string;
  labelX: number;
  labelY: number;
}

function edgeGeometry(from: Box, to: Box): EdgeGeometry {
  const fromLayer = LAYER_OF[from.node.type];
  const toLayer = LAYER_OF[to.node.type];
  if (fromLayer === toLayer) {
    const direction = to.left >= from.left ? 1 : -1;
    const x1 = from.left + (direction > 0 ? from.width : 0);
    const y1 = from.top + from.height / 2;
    const x2 = to.left + (direction > 0 ? 0 : to.width);
    const y2 = to.top + to.height / 2;
    const midX = (x1 + x2) / 2;
    return {
      d: `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`,
      labelX: midX,
      labelY: (y1 + y2) / 2 - 4,
    };
  }
  const downward = fromLayer < toLayer;
  const x1 = from.left + from.width / 2;
  const y1 = downward ? from.top + from.height : from.top;
  const x2 = to.left + to.width / 2;
  const y2 = downward ? to.top : to.top + to.height;
  const midY = (y1 + y2) / 2;
  return {
    d: `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`,
    labelX: (x1 + x2) / 2,
    labelY: midY - 4,
  };
}

function nodeMeta(node: GraphNode): string {
  if (node.type === "video") {
    return `${node.evidence_count} 条字幕证据`;
  }
  if (node.type === "concept") {
    return `${node.video_count ?? 1} 个视频 · ${node.evidence_count} 条证据`;
  }
  return node.video_id ? "来自已解析视频" : "要点卡片";
}

function nodeStat(node: GraphNode): string {
  if (node.type === "card") {
    return `${node.evidence_count} 证据`;
  }
  return `${node.card_count ?? 0} 卡`;
}

/** 手机横向图谱默认停在中心；用户手动滚动后不被重复打断。 */
export function useCenteredGraphViewport(data: GraphResult | null) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) {
      return;
    }
    const center = () => {
      if (canvas.scrollWidth > canvas.clientWidth) {
        canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2;
      }
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [data]);

  return ref;
}

interface GraphCanvasProps {
  data: GraphResult;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
  selectedId?: string | null;
}

export function GraphCanvas({
  data,
  onNodeSelect,
  onEdgeSelect,
  selectedId = null,
}: GraphCanvasProps) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);
  const [mapWidth, setMapWidth] = useState(1000);

  // 面板展开或窗口变化时按可用宽度重新分层，避免图谱被裁掉。
  useEffect(() => {
    const host = mapRef.current?.parentElement;
    if (!host) {
      return;
    }
    const update = () => {
      const available = Math.round(host.clientWidth - 2);
      if (available > 0) {
        setMapWidth(Math.max(MIN_W, Math.min(MAX_W, available)));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const { boxes, bands, height, hiddenCards } = useMemo(
    () => layout(data, mapWidth),
    [data, mapWidth],
  );
  const byId = useMemo(
    () => new Map(boxes.map((box) => [box.node.id, box])),
    [boxes],
  );

  const focusId = hoverId ?? selectedId;
  const focusSet = useMemo(() => {
    const set = new Set<string>();
    if (!focusId) {
      return set;
    }
    set.add(focusId);
    for (const edge of data.edges) {
      if (edge.source === focusId) {
        set.add(edge.target);
      }
      if (edge.target === focusId) {
        set.add(edge.source);
      }
    }
    return set;
  }, [data.edges, focusId]);

  const focusActive = focusId !== null;

  return (
    <div
      ref={mapRef}
      className={`graph-map${focusActive ? " has-focus" : ""}`}
      style={{ width: mapWidth, height }}
      onPointerLeave={() => setHoverId(null)}
    >
      <svg
        className="graph-band-layer"
        width={mapWidth}
        height={height}
        aria-hidden="true"
      >
        {bands.map((band) => (
          <g key={band.type} className={`graph-band is-${band.type}`}>
            <rect x={8} y={band.top} width={mapWidth - 16} height={band.height} rx={16} />
            <text x={24} y={band.top + 19}>
              {band.label}
            </text>
          </g>
        ))}
      </svg>

      <svg
        className="graph-edge-layer"
        width={mapWidth}
        height={height}
        role="group"
        aria-label={`${data.edges.length} 条关系`}
      >
        {data.edges.map((edge) => {
          const from = byId.get(edge.source);
          const to = byId.get(edge.target);
          if (!from || !to) {
            return null;
          }
          const geometry = edgeGeometry(from, to);
          const active =
            focusActive && (edge.source === focusId || edge.target === focusId);
          const dimmed = focusActive && !active;
          const label = EDGE_LABEL[edge.type] ?? edge.type;
          const showLabel = active || edge.type !== "MENTIONS";
          return (
            <g
              key={edge.id}
              className={`graph-edge is-${edge.type.toLowerCase()}${active ? " is-active" : ""}${dimmed ? " is-dimmed" : ""}`}
            >
              <path
                className="graph-edge-path"
                d={geometry.d}
                stroke={EDGE_COLOR[edge.type] ?? "var(--muted)"}
                strokeDasharray={EDGE_DASH[edge.type]}
              />
              {showLabel && (
                <text
                  className="graph-edge-label"
                  x={geometry.labelX}
                  y={geometry.labelY}
                  textAnchor="middle"
                >
                  {label}
                </text>
              )}
              <path
                className="graph-edge-hit"
                d={geometry.d}
                tabIndex={0}
                role="button"
                aria-label={`${label}：${from.node.label} 到 ${to.node.label}`}
                onClick={() => onEdgeSelect(edge)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onEdgeSelect(edge);
                  }
                }}
              >
                <title>{`${label}：${from.node.label} → ${to.node.label}`}</title>
              </path>
            </g>
          );
        })}
      </svg>

      <div className="graph-node-layer">
        {boxes.map((box, index) => {
          const node = box.node;
          const dimmed = focusActive && !focusSet.has(node.id);
          const selected = selectedId === node.id;
          const style: CSSProperties = {
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
            animationDelay: `${Math.min(index, 18) * 22}ms`,
          };
          return (
            <button
              key={node.id}
              type="button"
              className={`graph-node-card is-${node.type}${dimmed ? " is-dimmed" : ""}${selected ? " is-selected" : ""}`}
              style={style}
              aria-label={`${TYPE_LABEL[node.type]}：${node.label}`}
              title={node.label}
              onPointerEnter={() => setHoverId(node.id)}
              onFocus={() => setHoverId(node.id)}
              onBlur={() => setHoverId(null)}
              onClick={() => onNodeSelect(node)}
            >
              <span className="graph-node-top">
                <span className="graph-node-type">{TYPE_LABEL[node.type]}</span>
                <span className="graph-node-stat mono">{nodeStat(node)}</span>
              </span>
              <span className="graph-node-title">{truncate(node.label, node.type === "video" ? 26 : 18)}</span>
              <span className="graph-node-meta">{nodeMeta(node)}</span>
            </button>
          );
        })}
      </div>

      {hiddenCards > 0 && (
        <p className="graph-more-note mono">另有 {hiddenCards} 张卡片未铺开，用搜索缩小范围查看。</p>
      )}
    </div>
  );
}