interface KbMetricsProps {
  videos: number;
  cards: number;
  concepts: number;
  crossConcepts: number;
}

/** 知识库顶部四项统计。 */
export function KbMetrics({ videos, cards, concepts, crossConcepts }: KbMetricsProps) {
  return (
    <div className="metrics" role="group" aria-label="知识库概览">
      <div className="metric">
        <span className="metric-value">{videos}</span>
        <span className="metric-label">视频</span>
      </div>
      <div className="metric">
        <span className="metric-value">{cards}</span>
        <span className="metric-label">要点卡片</span>
      </div>
      <div className="metric">
        <span className="metric-value">{concepts}</span>
        <span className="metric-label">主题</span>
      </div>
      <div className="metric is-accent">
        <span className="metric-value">{crossConcepts}</span>
        <span className="metric-label">跨视频主题</span>
      </div>
    </div>
  );
}