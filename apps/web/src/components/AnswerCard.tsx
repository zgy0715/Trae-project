import type { ReactNode } from "react";

import type { QaCitation, QaResponse } from "@knowflow/contracts";

import { evidenceId } from "../lib/evidence";

interface AnswerCardProps {
  response: QaResponse;
  onCitation: (citation: QaCitation) => void;
  /** 有独立证据栏时可以关掉正文下方的引用列表，避免重复。 */
  showCitationList?: boolean;
}

const MARKER = /\[(\d+)\]/g;

/** 助手回答：正文里的 [n] 变成 E01 证据编号，没有内联标记的引用列在下方。 */
export function AnswerCard({
  response,
  onCitation,
  showCitationList = true,
}: AnswerCardProps) {
  const byIndex = new Map(response.citations.map((citation) => [citation.index, citation]));
  const used = new Set<number>();

  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of response.answer.matchAll(MARKER)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      parts.push(response.answer.slice(cursor, start));
    }
    const index = Number(match[1]);
    const citation = byIndex.get(index);
    if (citation) {
      used.add(index);
      parts.push(
        <button
          key={`cite-${start}`}
          type="button"
          className="qa-cite-index"
          aria-label={`查看证据 ${evidenceId(index)}：${citation.video_title}`}
          onClick={() => onCitation(citation)}
        >
          {evidenceId(index)}
        </button>,
      );
    } else {
      parts.push(match[0]);
    }
    cursor = start + match[0].length;
  }
  if (cursor < response.answer.length) {
    parts.push(response.answer.slice(cursor));
  }

  const rest = response.citations.filter((citation) => !used.has(citation.index));

  return (
    <div className={`qa-answer${response.refused ? " is-refused" : ""}`}>
      <p className="answer-text">{parts}</p>
      {showCitationList && rest.length > 0 && (
        <div className="qa-suggest">
          {rest.map((citation) => (
            <button
              key={citation.segment_id}
              type="button"
              className="tag"
              onClick={() => onCitation(citation)}
            >
              {evidenceId(citation.index)} · {citation.video_title}
            </button>
          ))}
        </div>
      )}
      <p className="inline-note">
        检索到 {response.evidence_count} 条证据 · {response.citations.length} 条有效引用
      </p>
      {response.refused && response.suggested_topics.length > 0 && (
        <div className="qa-suggest">
          {response.suggested_topics.map((topic) => (
            <span className="tag" key={topic}>
              {topic}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}