export interface SearchKey {
  key: string;
  isComposing?: boolean;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export type SearchAction = { type: "none" } | { type: "close" }
  | { type: "select"; index: number } | { type: "open"; index: number };

/** 输入法候选字确认优先；所有选择仅作用于当次已加载的结果。 */
export function searchKeyAction(event: SearchKey, count: number, selected: number, ready: boolean): SearchAction {
  if (event.isComposing || event.keyCode === 229) return { type: "none" };
  if (event.key === "Escape") return { type: "close" };
  if (event.ctrlKey || event.metaKey || event.altKey || !ready || count === 0) return { type: "none" };
  if (event.key === "ArrowDown") return { type: "select", index: selected < count - 1 ? selected + 1 : 0 };
  if (event.key === "ArrowUp") return { type: "select", index: selected > 0 ? selected - 1 : count - 1 };
  if (event.key === "Enter") return { type: "open", index: selected >= 0 && selected < count ? selected : 0 };
  return { type: "none" };
}
