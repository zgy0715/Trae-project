import { Link } from "../router";

interface Concept {
  name: string;
  card_count: number;
  video_count: number;
}

/** 知识库主题列表：点主题直接跳到卡片库的同名搜索。 */
export function KbConcepts({ concepts }: { concepts: Concept[] }) {
  return (
    <div className="concepts">
      {concepts.map((concept) => (
        <Link
          className="concept"
          key={concept.name}
          to={`/cards?q=${encodeURIComponent(concept.name)}`}
          title={`在卡片库查看「${concept.name}」`}
        >
          {concept.name}
          <span className="concept-count">
            {concept.card_count} 卡
            {concept.video_count > 1 ? ` · ${concept.video_count} 视频` : ""}
          </span>
        </Link>
      ))}
    </div>
  );
}