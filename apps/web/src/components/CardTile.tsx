import type { LearningCard, LearningVideo } from "@knowflow/contracts";

import { downloadCardImage, type CardImageInput } from "../lib/card-image";
import { cardTypeLabel, contentKindOf } from "../lib/content-kind";
import { formatRange, originalUrlAt } from "../lib/format";
import { DownloadIcon, EditIcon, ExternalIcon, EyeOffIcon, StarIcon } from "./icons";

export interface CardRow {
  card: LearningCard;
  video: LearningVideo;
}

function imageInput(row: CardRow): CardImageInput {
  const first = row.card.evidence[0];
  return {
    title: row.card.user_title ?? row.card.title,
    explanation: row.card.user_explanation ?? row.card.explanation,
    typeLabel: cardTypeLabel(contentKindOf(row.video), row.card.type),
    keyPoints: row.card.key_points,
    videoTitle: row.video.title,
    evidence: first
      ? {
          text: first.text,
          timeLabel: formatRange(first.start_seconds, first.end_seconds),
        }
      : null,
  };
}

interface CardTileProps {
  row: CardRow;
  query: string;
  expanded: boolean;
  starBusy: boolean;
  hiding: boolean;
  onToggleExpand: () => void;
  onEdit: () => void;
  onStar: () => void;
  onHide: () => void;
  onEvidence: () => void;
}

export function CardTile({
  row,
  query,
  expanded,
  starBusy,
  hiding,
  onToggleExpand,
  onEdit,
  onStar,
  onHide,
  onEvidence,
}: CardTileProps) {
  const first = row.card.evidence[0];
  const body = row.card.user_explanation ?? row.card.explanation;
  const long = body.length > 160;

  return (
    <article className={`note-card is-${row.card.type}`}>
      <header className="note-head">
        <span className={`card-type is-${row.card.type}`}>
          {cardTypeLabel(contentKindOf(row.video), row.card.type)}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          aria-label={`编辑《${row.card.user_title ?? row.card.title}》`}
          onClick={onEdit}
        >
          <EditIcon />
        </button>
        <button
          type="button"
          className={`icon-btn${row.card.starred ? " is-on" : ""}`}
          aria-label={`${row.card.starred ? "取消收藏" : "收藏"}《${row.card.user_title ?? row.card.title}》`}
          aria-pressed={row.card.starred}
          disabled={starBusy}
          onClick={onStar}
        >
          <StarIcon filled={row.card.starred} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={`隐藏《${row.card.user_title ?? row.card.title}》`}
          title="隐藏卡片（可在设置里恢复）"
          disabled={hiding}
          onClick={onHide}
        >
          <EyeOffIcon />
        </button>
      </header>

      <h3 className="note-title">{row.card.user_title ?? row.card.title}</h3>
      <p className={`note-text${long && !expanded ? " is-clamped" : ""}`}>{body}</p>
      {long && (
        <button type="button" className="btn btn-quiet btn-sm" onClick={onToggleExpand}>
          {expanded ? "收起" : "展开全文"}
        </button>
      )}
      {query && (row.card.user_title !== null || row.card.user_explanation !== null) && (
        row.card.title.toLowerCase().includes(query.toLowerCase())
        || row.card.explanation.toLowerCase().includes(query.toLowerCase())
      ) && <p className="inline-note">原内容也匹配“{query}” · 可打开视频查看</p>}
      {row.card.user_note && <p className="card-note">我的笔记：{row.card.user_note}</p>}
      {row.card.previous_analysis && <p className="inline-note">之前保存的整理 · 原字幕证据保留</p>}

      <footer className="note-foot">
        {first && (
          <a
            className="evidence-chip"
            href={originalUrlAt(row.video.original_url, first.start_seconds)}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalIcon />
            {formatRange(first.start_seconds, first.end_seconds)}
          </a>
        )}
        <button type="button" className="btn btn-quiet btn-sm" onClick={onEvidence}>
          查看原话
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() =>
            void downloadCardImage(
              imageInput(row),
              row.card.user_title ?? row.card.title,
            ).catch(() => {
              window.alert("生成卡片图失败，请刷新后重试。");
            })
          }
        >
          <DownloadIcon />
          存为图片
        </button>
      </footer>
    </article>
  );
}