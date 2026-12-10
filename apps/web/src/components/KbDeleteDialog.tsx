import { Dialog } from "./Dialog";
import { ErrorBar } from "./Bars";

interface KbDeleteDialogProps {
  open: boolean;
  name: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onDismissError: () => void;
  onConfirm: () => void;
}

/** 删除知识库的二次确认；明确说明只移除归属，不删视频与卡片。 */
export function KbDeleteDialog({
  open,
  name,
  busy,
  error,
  onClose,
  onDismissError,
  onConfirm,
}: KbDeleteDialogProps) {
  return (
    <Dialog open={open} title="删除知识库" onClose={onClose}>
      <p className="delete-warning">
        删除「{name}」后，它与视频的归属关系会消失；视频、字幕、解析结果、卡片和对话都不会被删除。
      </p>
      <ErrorBar message={error} onDismiss={onDismissError} />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          取消
        </button>
        <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
          {busy ? "正在删除" : "确认删除"}
        </button>
      </div>
    </Dialog>
  );
}