import type { KnowledgeBaseSummary } from "@knowflow/contracts";

interface LibraryFiltersProps {
  sort: "created" | "title";
  kbFilter: string;
  kbs: KnowledgeBaseSummary[] | null;
  onSort: (sort: "created" | "title") => void;
  onKb: (kbId: string) => void;
}

export function LibraryFilters({
  sort,
  kbFilter,
  kbs,
  onSort,
  onKb,
}: LibraryFiltersProps) {
  return (
    <>
      <label className="card-kind-filter">
        <span className="sr-only">排序</span>
        <select
          className="input"
          value={sort}
          onChange={(event) => onSort(event.currentTarget.value as "created" | "title")}
        >
          <option value="created">最新添加</option>
          <option value="title">按标题</option>
        </select>
      </label>
      <label className="card-kind-filter">
        <span className="sr-only">按知识库筛选</span>
        <select
          className="input"
          value={kbFilter}
          onChange={(event) => onKb(event.currentTarget.value)}
        >
          <option value="">全部知识库</option>
          {(kbs ?? []).map((kb) => (
            <option key={kb.id} value={kb.id}>
              {kb.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}