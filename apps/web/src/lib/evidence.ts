/** 证据编号：与回答正文里的 [n] 保持一致，方便在正文与证据栏之间对照。 */
export function evidenceId(index: number): string {
  const safe = Number.isFinite(index) ? Math.max(1, Math.floor(index)) : 1;
  return `[${safe}]`;
}