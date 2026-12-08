import type { GraphEdge, GraphNode } from "@knowflow/contracts";

interface GraphPreviewProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  onNodeSelect: (node: GraphNode) => void;
}

const VIEW_W = 1160;
const VIEW_H = 540;

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function conceptRadius(cardCount: number): number {
  if (cardCount >= 4) {
    return 74;
  }
  if (cardCount >= 2) {
    return 60;
  }
  return 46;
}

interface Placement {
  x: number;
  y: number;
  r: number;
  labelX: number;
  labelY: number;
  anchor: "middle" | "start" | "end";
}

/**
 * 静态预览用确定性同心布局：视频在中心，概念沿外圈均匀分布，标签沿径向朝外。
 * 与 G6 的 concentric 布局意图形一致，切换时不至于跳变太远。
 */
export function GraphPreview({ nodes, edges, onNodeSelect }: GraphPreviewProps) {
  const videos = nodes.filter((node) => node.type === "video");
  const concepts = nodes.filter((node) => node.type === "concept");
  const cx = VIEW_W / 2;
  const cy = VIEW_H / 2;
  const count = concepts.length;
  const ringR = count === 0 ? 0 : Math.max(150, Math.min(226, 16 * count + 58));

  const positions = new Map<string, Placement>();
  videos.forEach((video, index) => {
    const offset = videos.length === 1 ? 0 : index === 0 ? -86 : 86;
    positions.set(video.id, {
      x: cx,
      y: cy + offset,
      r: 0,
      labelX: cx,
      labelY: cy + offset,
      anchor: "middle",
    });
  });
  concepts.forEach((concept, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / Math.max(1, count);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const r = conceptRadius(concept.card_count ?? 0) / 2;
    const x = cx + ringR * cos;
    const y = cy + ringR * sin;
    positions.set(concept.id, {
      x,
      y,
      r,
      labelX: x + (r + 15) * cos,
      labelY: y + (r + 15) * sin + 5,
      anchor: cos > 0.35 ? "start" : cos < -0.35 ? "end" : "middle",
    });
  });

  return (
    <svg
      className="graph-preview"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      role="img"
      aria-label={`知识图谱预览：${videos.length} 个视频，${concepts.length} 个概念`}
      preserveAspectRatio="xMidYMid meet"
    >
      <g className="graph-preview-edges">
        {edges.map((edge) => {
          const from = positions.get(edge.source);
          const to = positions.get(edge.target);
          if (!from || !to) {
            return null;
          }
          return (
            <line
              key={edge.id}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={edge.origin === "proposed" ? "#a1600a" : "rgba(23, 22, 26, 0.22)"}
              strokeWidth={edge.origin === "proposed" ? 1.5 : 1}
              strokeDasharray={edge.origin === "proposed" ? "6 6" : undefined}
            />
          );
        })}
      </g>

      {concepts.map((concept) => {
        const spot = positions.get(concept.id);
        if (!spot) {
          return null;
        }
        return (
          <g
            key={concept.id}
            className="graph-preview-node"
            onClick={() => onNodeSelect(concept)}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onNodeSelect(concept);
              }
            }}
          >
            <circle
              cx={spot.x}
              cy={spot.y}
              r={spot.r}
              fill="rgba(15, 107, 88, 0.14)"
              stroke="#0f6b58"
              strokeWidth={1}
            />
            <text
              x={spot.labelX}
              y={spot.labelY}
              textAnchor={spot.anchor}
              fontSize={14}
              fill="#17161a"
              stroke="#faf9f6"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {truncate(concept.label, 10)}
            </text>
          </g>
        );
      })}

      {videos.map((video) => {
        const spot = positions.get(video.id);
        if (!spot) {
          return null;
        }
        return (
          <g
            key={video.id}
            className="graph-preview-node"
            onClick={() => onNodeSelect(video)}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onNodeSelect(video);
              }
            }}
          >
            <rect
              x={spot.x - 100}
              y={spot.y - 28}
              width={200}
              height={56}
              rx={14}
              fill="#17161a"
            />
            <text
              x={spot.x}
              y={spot.y + 5}
              textAnchor="middle"
              fontSize={15}
              fill="#fdfcfa"
            >
              {truncate(video.label, 17)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
