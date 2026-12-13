import type { CSSProperties } from "react";

import type { QaCitation, QaThreadMessage } from "@knowflow/contracts";

import { splitCitationText } from "../../lib/citation-text";
import { formatDateTime } from "../../lib/format";

interface ChatMessageProps {
  message: QaThreadMessage;
  turnIndex: number;
  index: number;
  onCitation: (message: QaThreadMessage, citation: QaCitation) => void;
  onShowEvidence: (message: QaThreadMessage) => void;
}

/** 一条消息：用户右对齐气泡，助手全宽并带引用编号。 */
export function ChatMessage({
  message,
  turnIndex,
  index,
  onCitation,
  onShowEvidence,
}: ChatMessageProps) {
  const isUser = message.role === "user";
  const citations = message.citations;
  const citationsByIndex = new Map(citations.map((citation) => [citation.index, citation]));

  return (
    <article
      className={`chat-turn${isUser ? " is-user" : ""}`}
      style={{ "--i": Math.min(index, 8) } as CSSProperties}
    >
      {!isUser && (
        <div className="chat-role">
          <span className="chat-mark" aria-hidden="true">
            K
          </span>
          <span className="chat-role-name">KnowFlow</span>
          <span className="chat-role-meta">第 {turnIndex} 轮</span>
          {message.model && <span className="chat-role-meta">{message.model}</span>}
          <span className="chat-role-meta">{formatDateTime(message.created_at)}</span>
        </div>
      )}

      <div className="chat-bubble">
        <p className="chat-text">
          {splitCitationText(message.content).map((part, partIndex) => {
            const citation = part.index === null ? null : citationsByIndex.get(part.index);
            if (citation) {
              return (
                <button
                  key={`${part.text}-${partIndex}`}
                  type="button"
                  className="chat-inline-cite"
                  aria-label={`第 ${citation.index} 条证据`}
                  onClick={() => onCitation(message, citation)}
                >
                  {part.text}
                </button>
              );
            }
            return <span key={`text-${partIndex}`}>{part.text}</span>;
          })}
        </p>

        {!isUser && citations.length > 0 && (
          <div className="chat-cites">
            {citations.slice(0, 6).map((citation) => (
              <button
                key={citation.segment_id}
                type="button"
                className="chat-cite mono"
                aria-label={`第 ${citation.index} 条证据`}
                onClick={() => onCitation(message, citation)}
              >
                [{citation.index}]
              </button>
            ))}
            {citations.length > 6 && (
              <button
                type="button"
                className="chat-cite"
                onClick={() => onShowEvidence(message)}
              >
                +{citations.length - 6}
              </button>
            )}
            <button
              type="button"
              className="chat-cites-all"
              onClick={() => onShowEvidence(message)}
            >
              查看全部证据
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
