export interface CitationTextPart {
  text: string;
  /** 引用编号；普通文字为 null。 */
  index: number | null;
}

/** 把回答正文里的 [1]、[2] 拆出来，供渲染成可点击引用。 */
export function splitCitationText(content: string): CitationTextPart[] {
  const parts: CitationTextPart[] = [];
  const pattern = /\[(\d+)\]/g;
  let last = 0;
  for (let match = pattern.exec(content); match; match = pattern.exec(content)) {
    if (match.index > last) {
      parts.push({ text: content.slice(last, match.index), index: null });
    }
    const index = Number(match[1]);
    parts.push({
      text: match[0],
      index: Number.isInteger(index) && index > 0 ? index : null,
    });
    last = match.index + match[0].length;
  }
  if (last < content.length) {
    parts.push({ text: content.slice(last), index: null });
  }
  return parts;
}