interface Props {
  total: number;
  offset: number;
  limit: number;
  busy?: boolean;
  onChange: (offset: number) => void;
}

export function Pagination({ total, offset, limit, busy = false, onChange }: Props) {
  if (total <= limit) return null;
  return <nav className="pagination" aria-label="列表翻页">
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || offset === 0}
      onClick={() => onChange(Math.max(0, offset - limit))}>上一页</button>
    <span className="inline-note" role="status">{offset + 1}–{Math.min(offset + limit, total)} / {total}</span>
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || offset + limit >= total}
      onClick={() => onChange(offset + limit)}>下一页</button>
  </nav>;
}
