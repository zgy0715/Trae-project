/** 证据编号：与回答里的引用顺序一致，固定两位，方便在正文与证据栏之间对照。 */
export function evidenceId(index: number): string {
  const safe = Number.isFinite(index) ? Math.max(1, Math.floor(index)) : 1;
  return `E${String(safe).padStart(2, "0")}`;
}