import type { KnowledgeBaseSummary } from "@knowflow/contracts";

interface LibraryBatchBarProps {
  selectedCount: number;
  allCount: number;
  kbs: KnowledgeBaseSummary[] | null;
  kbId: string;
  busy: boolean;
  onKb: (kbId: string) => void;
  onSelectAll: () => void;
  onAddToKb: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onCancel: () => void;
}

export function LibraryBatchBar({
  selectedCount,
  allCount,
  kbs,
  kbId,
  busy,
  onKb,
  onSelectAll,
  onAddToKb,
  onArchive,
  onDelete,
  onCancel,
}: LibraryBatchBarProps) {
  return (
    <div className="banner batch-bar" role="status">
      <span className="banner-text">已选 {selectedCount} 个视频</span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onSelectAll}>
        {selectedCount === allCount && allCount > 0 ? "取消全选" : "全选当前页"}
      </button>
      <select
        className="input"
        value={kbId}
        onChange={(event) => onKb(event.currentTarget.value)}
        aria-label="批量加入的知识库"
      >
        <option value="">选择知识库</option>
        {(kbs ?? []).map((kb) => (
          <option key={kb.id} value={kb.id}>
            {kb.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onAddToKb}
        disabled={busy || selectedCount === 0 || !kbId}
      >
        加入知识库
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onArchive}
        disabled={busy || selectedCount === 0}
      >
        归档
      </button>
      <button
        type="button"
        className="btn btn-danger btn-sm"
        onClick={onDelete}
        disabled={busy || selectedCount === 0}
      >
        删除
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
        取消
      </button>
    </div>
  );
}