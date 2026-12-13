import { useState } from "react";

import type { LearningCard } from "@knowflow/contracts";

import { formatClock } from "../lib/format";
import { styles } from "./panel-styles";

interface AnalysisCardsProps {
  cards: LearningCard[];
  onSeek: (seconds: number) => void;
  onReadSubtitles: () => void;
}

/** 解析结果的第一屏：要点 + 可点的字幕引用，长文默认折叠。 */
export function AnalysisCards({ cards, onSeek, onReadSubtitles }: AnalysisCardsProps) {
  const [expandedCards, setExpandedCards] = useState<Set<string>>(() => new Set());

  if (cards.length === 0) {
    return (
      <div style={styles.block}>
        <p style={styles.note}>这次解析没有生成要点，可以看速览或重新读取。</p>
        <button type="button" style={styles.secondary} onClick={onReadSubtitles}>
          重新读取并整理
        </button>
      </div>
    );
  }

  return (
    <div style={styles.block}>
      <p style={styles.note}>
        点下面任意一条引用或时间，播放器会跳回视频那一刻核对原话。
      </p>
      {cards.map((card) => {
        const body = card.user_explanation ?? card.explanation;
        const expanded = expandedCards.has(card.id);
        const long = body.length > 120;
        return (
          <div key={card.id} style={styles.row}>
            <span style={styles.rowTitle}>{card.user_title ?? card.title}</span>
            <span style={long && !expanded ? styles.rowTextClamp : styles.rowText}>
              {body}
            </span>
            {long && (
              <button
                type="button"
                style={styles.inlineLink}
                onClick={() =>
                  setExpandedCards((current) => {
                    const next = new Set(current);
                    if (next.has(card.id)) {
                      next.delete(card.id);
                    } else {
                      next.add(card.id);
                    }
                    return next;
                  })
                }
              >
                {expanded ? "收起" : "展开全文"}
              </button>
            )}
            {card.evidence.slice(0, 2).map((segment) => (
              <button
                key={segment.segment_id}
                type="button"
                style={styles.quote}
                onClick={() => onSeek(segment.start_seconds)}
              >
                <span style={styles.quoteText}>{segment.text}</span>
                <span style={styles.quoteMeta}>
                  {formatClock(segment.start_seconds)} · 点这里跳回视频
                </span>
              </button>
            ))}
            {card.evidence.length > 2 && (
              <span style={styles.note}>另有 {card.evidence.length - 2} 段字幕证据</span>
            )}
          </div>
        );
      })}
    </div>
  );
}