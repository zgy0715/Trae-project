import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import type { GraphEdge, GraphNode, GraphResult } from "@knowflow/contracts";

const W = 1200;
const H = 620;
const CX = W / 2;
const CY = H / 2;

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

interface Spot {
  node: GraphNode;
  x: number;
  y: number;
  radius: number;
  labelX: number;
  labelY: number;
  anchor: "middle" | "start" | "end";
}

function conceptRadius(cardCount: number): number {
  return 18 + Math.min(5, cardCount) * 2.6;
}

/**
 * 确定性椭圆轨道布局：视频居中竖排，概念沿椭圆均匀分布，卡片在最外圈。
 * 零迭代、零力导，不占用主线程，切换数据时也不会跳。
 */
function layout(result: GraphResult): { spots: Spot[]; byId: Map<string, Spot> } {
  const videos = result.nodes.filter((node) => node.type === "video");
  const concepts = result.nodes.filter((node) => node.type === "concept");
  const cards = result.nodes.filter((node) => node.type === "card");

  const spots: Spot[] = [];
  const byId = new Map<string, Spot>();

  const videoGap = videos.length > 2 ? 104 : 120;
  videos.forEach((video, index) => {
    const y = CY + (index - (videos.length - 1) / 2) * videoGap;
    const spot: Spot = {
      node: video,
      x: CX,
      y,
      radius: 0,
      labelX: CX,
      labelY: y + 5,
      anchor: "middle",
    };
    spots.push(spot);
    byId.set(video.id, spot);
  });

  const innerCount = Math.min(concepts.length, 11);
  const ringOne = concepts.slice(0, innerCount);
  const ringTwo = concepts.slice(innerCount);

  const placeRing = (
    list: GraphNode[],
    rx: number,
    ry: number,
    offset: number,
    total: number,
  ) => {
    list.forEach((concept, index) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * (index + offset)) / Math.max(1, total);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const radius = conceptRadius(concept.card_count ?? 0);
      const x = CX + rx * cos;
      const y = CY + ry * sin;
      const spot: Spot = {
        node: concept,
        x,
        y,
        radius,
        labelX: x + (radius + 12) * cos,
        labelY: y + (radius + 12) * sin + 4,
        anchor: cos > 0.35 ? "start" : cos < -0.35 ? "end" : "middle",
      };
      spots.push(spot);
      byId.set(concept.id, spot);
    });
  };

  placeRing(ringOne, 318, 206, 0, Math.max(ringOne.length, 6));
  if (ringTwo.length > 0) {
    placeRing(ringTwo, 456, 276, 0, Math.max(ringTwo.length, 6));
  }

  if (cards.length > 0) {
    cards.slice(0, 40).forEach((card, index) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * index) / Math.max(1, Math.min(cards.length, 40));
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = CX + 552 * cos;
      const y = CY + 318 * sin;
      const spot: Spot = {
        node: card,
        x,
        y,
        radius: 8,
        labelX: x,
        labelY: y,
        anchor: "middle",
      };
      spots.push(spot);
      byId.set(card.id, spot);
    });
  }

  return { spots, byId };
}

interface GraphCanvasProps {
  data: GraphResult;
  onNodeSelect: (node: GraphNode) => void;
  onEdgeSelect: (edge: GraphEdge) => void;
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

export function GraphCanvas({ data, onNodeSelect, onEdgeSelect }: GraphCanvasProps) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const { spots, byId } = useMemo(() => layout(data), [data]);

  const neighbors = useMemo(() => {
    const set = new Set<string>();
    if (!hoverId) {
      return set;
    }
    set.add(hoverId);
    for (const edge of data.edges) {
      if (edge.source === hoverId) {
        set.add(edge.target);
      }
      if (edge.target === hoverId) {
        set.add(edge.source);
      }
    }
    return set;
  }, [data.edges, hoverId]);

  const dimmed = (id: string) => (hoverId ? !neighbors.has(id) : false);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="group"
      aria-label={`知识图谱：${data.nodes.length} 个节点，${data.edges.length} 条关系`}
      preserveAspectRatio="xMidYMid meet"
      className={hoverId ? "has-focus" : undefined}
      style={{ position: "relative" }}
      onPointerLeave={() => setHoverId(null)}
    >
      <g aria-hidden="true">
        <ellipse
          cx={CX}
          cy={CY}
          rx={318}
          ry={206}
          fill="none"
          stroke="var(--ink-2)"
          strokeOpacity={0.08}
          strokeDasharray="2 8"
        />
        {data.nodes.some((node) => node.type === "concept") && (
          <ellipse
            cx={CX}
            cy={CY}
            rx={456}
            ry={276}
            fill="none"
            stroke="var(--ink-2)"
            strokeOpacity={0.06}
            strokeDasharray="2 8"
          />
        )}
      </g>

      <g>
        {data.edges.map((edge) => {
          const from = byId.get(edge.source);
          const to = byId.get(edge.target);
          if (!from || !to) {
            return null;
          }
          const active = hoverId !== null && (edge.source === hoverId || edge.target === hoverId);
          const isCrossKb = edge.type === "CROSS_KB";
          const opacity = hoverId
            ? active
              ? 1
              : 0.16
            : isCrossKb
              ? 0.85
              : edge.origin === "proposed"
                ? 0.55
                : 0.35;
          return (
            <g key={edge.id} className="graph-edge">
              <line
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                // 已接受的跨库连接用强调色实线，与同库内关系区分。
                stroke={
                  isCrossKb
                    ? "#1d7a4a"
                    : edge.origin === "proposed"
                      ? "#9a6512"
                      : "#3d382e"
                }
                strokeOpacity={opacity}
                strokeWidth={active || isCrossKb ? 1.6 : 0.9}
                strokeDasharray={edge.origin === "proposed" ? "5 5" : undefined}
              />
              <line
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke="transparent"
                strokeWidth={12}
                style={{ cursor: "pointer" }}
                onClick={() => onEdgeSelect(edge)}
              >
                <title>{edge.type}</title>
              </line>
            </g>
          );
        })}
      </g>

      <g>
        {spots.map((spot, index) => {
          const node = spot.node;
          const isVideo = node.type === "video";
          const isConcept = node.type === "concept";
          const style: CSSProperties = {
            animation: "graphIn .55s cubic-bezier(.22,.88,.28,1) both",
            animationDelay: `${Math.min(index, 18) * 24}ms`,
          };

          return (
            <g
              key={node.id}
              className={`graph-node${dimmed(node.id) ? " is-dimmed" : ""}`}
              style={style}
              role="button"
              tabIndex={0}
              aria-label={node.label}
              onPointerEnter={() => setHoverId(node.id)}
              onClick={() => onNodeSelect(node)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onNodeSelect(node);
                }
              }}
            >
              {isVideo ? (
                <rect
                  x={spot.x - 104}
                  y={spot.y - 44}
                  width={208}
                  height={88}
                  fill="transparent"
                />
              ) : (
                <circle cx={spot.x} cy={spot.y} r={44} fill="transparent" />
              )}
              <title>{node.label}</title>
              {isVideo ? (
                <>
                  <rect
                    x={spot.x - 104}
                    y={spot.y - 28}
                    width={208}
                    height={56}
                    rx={12}
                    fill="var(--ink)"
                  />
                  <text
                    x={spot.labelX}
                    y={spot.labelY}
                    textAnchor="middle"
                    fontSize={13.5}
                    fill="#ffffff"
                    style={{ fontWeight: 500 }}
                  >
                    {truncate(node.label, 18)}
                  </text>
                </>
              ) : isConcept ? (
                <>
                  <circle
                    cx={spot.x}
                    cy={spot.y}
                    r={spot.radius}
                    fill="var(--surface)"
                    stroke="var(--accent)"
                    strokeWidth={1}
                    strokeOpacity={0.55}
                  />
                  {(node.card_count ?? 0) > 0 && (
                    <text
                      x={spot.x}
                      y={spot.y + 4}
                      textAnchor="middle"
                      fontSize={11}
                      fill="var(--accent)"
                      fillOpacity={0.85}
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      {node.card_count}
                    </text>
                  )}
                  <text
                    x={spot.labelX}
                    y={spot.labelY}
                    textAnchor={spot.anchor}
                    fontSize={13}
                    fill="#3d382e"
                    stroke="var(--surface)"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {truncate(node.label, 14)}
                  </text>
                </>
              ) : (
                <>
                  <circle
                    cx={spot.x}
                    cy={spot.y}
                    r={spot.radius}
                    fill="var(--surface)"
                    stroke="var(--ink-2)"
                    strokeOpacity={0.35}
                    strokeWidth={1}
                  />
                </>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
