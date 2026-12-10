/**
 * 卡片图：把一张要点卡片排成 1080 宽的 SVG，再在浏览器里转成 PNG。
 *
 * 不引入图片/截图库：文字换行、配色和排版都在这里完成，
 * 导出结果与页面卡片同一套口径（标题、说明、要点、证据时间）。
 */

export interface CardImageEvidence {
  text: string;
  timeLabel: string;
}

export interface CardImageInput {
  title: string;
  explanation: string;
  typeLabel: string;
  keyPoints: string[];
  videoTitle: string;
  evidence: CardImageEvidence | null;
}

export interface CardSvg {
  svg: string;
  width: number;
  height: number;
}

const WIDTH = 1080;
const PAD = 72;
const BODY_WIDTH = WIDTH - PAD * 2;

const INK = "#0e1116";
const INK_2 = "#39414f";
const MUTED = "#687182";
const LINE = "#e5e8ee";
const ACCENT = "#1f4bff";
const ACCENT_INK = "#1538cc";
const SURFACE = "#f1f3f6";
const FONT = "'PingFang SC','Microsoft YaHei','Noto Sans CJK SC',system-ui,sans-serif";

/** 按字符宽度换行；拉丁词尽量整词换行，超出 maxLines 时截断加省略号。 */
export function wrapText(text: string, maxChars: number, maxLines = 8): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || maxChars <= 0 || maxLines <= 0) {
    return [];
  }
  const lines: string[] = [];
  let current = "";
  const push = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed) {
      lines.push(trimmed);
    }
  };

  for (const char of Array.from(clean)) {
    if (Array.from(current).length < maxChars) {
      current += char;
      continue;
    }
    const spaceAt = current.lastIndexOf(" ");
    if (spaceAt > Math.floor(maxChars * 0.6)) {
      push(current.slice(0, spaceAt));
      current = `${current.slice(spaceAt + 1)}${char}`.trimStart();
    } else {
      push(current);
      current = char.trimStart();
    }
    if (lines.length >= maxLines) {
      break;
    }
  }
  if (lines.length < maxLines) {
    push(current);
  } else if (current.trim()) {
    const last = Array.from(lines[lines.length - 1] ?? "");
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
  }
  return lines.slice(0, maxLines);
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function textLine(
  parts: string[],
  x: number,
  y: number,
  size: number,
  fill: string,
  weight = 400,
): string {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}">${parts
    .map(escapeXml)
    .join("")}</text>`;
}

export function buildCardSvg(input: CardImageInput): CardSvg {
  const titleLines = wrapText(input.title, 21, 3);
  const bodyLines = wrapText(input.explanation, 33, 9);
  const pointBlocks = input.keyPoints
    .filter((point) => point.trim())
    .slice(0, 3)
    .map((point) => wrapText(point, 32, 2));
  const evidenceLines = input.evidence
    ? wrapText(input.evidence.text, 35, 4)
    : [];

  let y = 0;
  const pieces: string[] = [];

  // 顶部品牌与类型
  pieces.push(`<rect x="0" y="0" width="${WIDTH}" height="8" fill="${ACCENT}" />`);
  pieces.push(
    `<text x="${PAD}" y="78" font-family="${FONT}" font-size="24" font-weight="640" fill="${INK}">KnowFlow</text>`,
  );
  const pillWidth = Math.max(96, input.typeLabel.length * 22 + 44);
  pieces.push(
    `<rect x="${WIDTH - PAD - pillWidth}" y="54" width="${pillWidth}" height="40" rx="20" fill="${SURFACE}" />`,
  );
  pieces.push(
    `<text x="${WIDTH - PAD - pillWidth / 2}" y="80" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="560" fill="${ACCENT_INK}">${escapeXml(
      input.typeLabel,
    )}</text>`,
  );

  // 标题
  y = 180;
  for (const line of titleLines) {
    pieces.push(textLine([line], PAD, y, 46, INK, 600));
    y += 62;
  }
  if (titleLines.length === 0) {
    y += 10;
  }

  // 分隔线
  y += 6;
  pieces.push(
    `<line x1="${PAD}" y1="${y}" x2="${WIDTH - PAD}" y2="${y}" stroke="${LINE}" stroke-width="2" />`,
  );
  y += 52;

  // 说明
  for (const line of bodyLines) {
    pieces.push(textLine([line], PAD, y, 27, INK_2));
    y += 46;
  }

  // 要点
  if (pointBlocks.length > 0) {
    y += 22;
    pieces.push(
      `<text x="${PAD}" y="${y}" font-family="${FONT}" font-size="21" font-weight="560" fill="${MUTED}">要点</text>`,
    );
    y += 40;
    for (const block of pointBlocks) {
      block.forEach((line, index) => {
        if (index === 0) {
          pieces.push(`<circle cx="${PAD + 6}" cy="${y - 8}" r="5" fill="${ACCENT}" />`);
          pieces.push(textLine([line], PAD + 28, y, 25, INK_2));
        } else {
          pieces.push(textLine([line], PAD + 28, y, 25, INK_2));
        }
        y += 38;
      });
      y += 12;
    }
  }

  // 证据
  if (input.evidence && evidenceLines.length > 0) {
    y += 20;
    const boxHeight = 44 + evidenceLines.length * 36 + 40;
    pieces.push(
      `<rect x="${PAD}" y="${y}" width="${BODY_WIDTH}" height="${boxHeight}" rx="16" fill="${SURFACE}" />`,
    );
    let quoteY = y + 46;
    for (const line of evidenceLines) {
      pieces.push(textLine([line], PAD + 28, quoteY, 23, INK_2));
      quoteY += 36;
    }
    pieces.push(
      `<text x="${PAD + 28}" y="${y + boxHeight - 20}" font-family="${FONT}" font-size="20" font-weight="560" fill="${ACCENT_INK}">${escapeXml(
        input.evidence.timeLabel,
      )}</text>`,
    );
    y += boxHeight;
  }

  // 页脚
  y += 58;
  pieces.push(
    `<line x1="${PAD}" y1="${y}" x2="${WIDTH - PAD}" y2="${y}" stroke="${LINE}" stroke-width="2" />`,
  );
  y += 40;
  for (const line of wrapText(input.videoTitle, 30, 2)) {
    pieces.push(textLine([line], PAD, y, 22, MUTED));
    y += 32;
  }
  y += 8;
  pieces.push(
    `<text x="${PAD}" y="${y}" font-family="${FONT}" font-size="20" fill="${MUTED}">来自 B 站视频 · 在 KnowFlow 点回原字幕时间</text>`,
  );

  const height = Math.max(640, y + PAD);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">`,
    `<rect width="${WIDTH}" height="${height}" fill="#ffffff" />`,
    ...pieces,
    "</svg>",
  ].join("");
  return { svg, width: WIDTH, height };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("卡片图渲染失败"));
    image.src = url;
  });
}

export async function renderCardPng(input: CardImageInput): Promise<Blob> {
  const { svg, width, height } = buildCardSvg(input);
  const url = URL.createObjectURL(
    new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
  );
  try {
    const image = await loadImage(url);
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("浏览器不支持画布导出");
    }
    context.scale(scale, scale);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("卡片图编码失败"));
        }
      }, "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60) || "知卡片";
}

export async function downloadCardImage(
  input: CardImageInput,
  fileName: string,
): Promise<void> {
  const blob = await renderCardPng(input);
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${safeFileName(fileName)}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}