import type { VideoListItem } from "@knowflow/contracts";

import { Dialog } from "./Dialog";
import { ErrorBar } from "./Bars";
import { formatClock, partLabel } from "../lib/format";

interface VideoDeleteDialogProps {
  video: VideoListItem;
  duplicateCount: number;
  error: string | null;
  busy: boolean;
  onDismissError: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function VideoDeleteDialog({
  video,
  duplicateCount,
  error,
  busy,
  onDismissError,
  onCancel,
  onConfirm,
}: VideoDeleteDialogProps) {
  return (
    <Dialog open title="删除视频" onClose={onCancel} closeDisabled={busy}>
      <div className="stack">
        <p>
          删除《{video.title}》后，它的字幕、分析、卡片和证据会一起清理，
          并从所有知识库移除；这个操作不能撤销。
        </p>
        <p className="inline-note">
          {partLabel(video.part_number)} ·{" "}
          {video.duration_seconds ? `${formatClock(video.duration_seconds)} · ` : ""}
          {video.segment_count} 段字幕 · {video.video_key}
        </p>
        {duplicateCount > 1 && (
          <p className="inline-note">
            当前列表有多个同名视频，请用分 P、时长和 BV 号确认要删的是哪一个。
          </p>
        )}
        <p className="inline-note">
          想保留内容又不想在列表里看到它，可以先用「归档」。
        </p>
        <ErrorBar message={error} onDismiss={onDismissError} />
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? "正在删除…" : "确认删除"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}