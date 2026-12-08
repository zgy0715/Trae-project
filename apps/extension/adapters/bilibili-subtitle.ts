/**
 * B 站页面可见字幕：Spike 结论与降级实现（TV-05）。
 *
 * Spike 结论（2026-12-08，记录见 docs/14_技术验证记录.md 的 TV-05 小节）：
 * - B 站字幕来自 `x/player/v2?bvid=&cid=`，返回 `subtitle.list[]`，其中 `url`
 *   指向 `.json` 字幕文件（不是 SRT/VTT）。
 * - 构造该请求必须先拿到 `cid`；而 CID 获取在 TV-02 中仍是未实现项
 *   （当前 `video_key` 只用规范化后的 p 参数）。
 * - AI 自动生成字幕（`ai-zh`）在不带用户会话时通常不返回。
 *
 * 因此 P0 不自动抓取字幕，只做两件事：
 * 1. 在页面上检测“字幕是否可用”，给用户明确提示；
 * 2. 保持用户上传 SRT/VTT 作为主路径（保底交付，见 docs/02 §5）。
 *
 * 不伪造任何字幕内容或质量报告：未下载到真实片段前，不产出 SubtitleTrack。
 */

/** B 站字幕 API 响应（只声明本项目会用到的字段）。 */
export interface BilibiliSubtitleListResponse {
  code: number;
  message: string;
  data?: {
    subtitle?: {
      subtitles?: BilibiliSubtitleItem[];
    };
  };
}

export interface BilibiliSubtitleItem {
  id: number;
  /** 字幕所属的 CID；用于校验与当前分 P 一致。 */
  cid?: number;
  label: string;
  language: string;
  language_display?: string;
  /** AI 生成字幕的类型标记。 */
  ai_type?: number;
  /** 字幕文件地址（.json），不是 SRT/VTT。 */
  url?: string;
}

export type SubtitleAvailabilityReason =
  | "button_found_panel_open"
  | "button_found_panel_closed"
  | "button_not_found";

export interface SubtitleAvailability {
  /** 页面是否出现字幕入口按钮；不代表一定有字幕轨。 */
  entryVisible: boolean;
  panelVisible: boolean;
  reason: SubtitleAvailabilityReason;
  message: string;
}

const SUBTITLE_ENTRY_SELECTORS = [
  ".bpx-player-ctrl-subtitle",
  ".bilibili-player-video-btn-subtitle",
  ".bpx-player-ctrl-btn[aria-label*='字幕']",
];

const SUBTITLE_PANEL_SELECTORS = [
  ".bpx-player-subtitle-panel",
  ".bilibili-player-video-subtitle",
];

function findAny(root: ParentNode, selectors: string[]): HTMLElement | null {
  for (const selector of selectors) {
    const element = root.querySelector<HTMLElement>(selector);
    if (element) {
      return element;
    }
  }
  return null;
}

/**
 * 元素是否真的可见。
 *
 * B 站的播放器控件和字幕面板常驻 DOM、靠 class/样式隐藏，只看 querySelector
 * 命中会把“隐藏的面板”误报成“已打开”。这里同时检查隐藏属性、内联样式与
 * 计算样式；在无布局环境（测试）里 getComputedStyle 不可用时回退为“按可见处理”。
 */
export function isElementVisible(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  if (typeof element.hasAttribute === "function") {
    if (element.hasAttribute("hidden")) {
      return false;
    }
    if (element.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
  }
  const inline = (element as HTMLElement).style;
  if (inline) {
    if (inline.display === "none" || inline.visibility === "hidden") {
      return false;
    }
    if (inline.opacity !== "" && Number(inline.opacity) === 0) {
      return false;
    }
  }
  const view = element.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") {
    return true;
  }
  const computed = view.getComputedStyle(element);
  if (computed.display === "none" || computed.visibility === "hidden") {
    return false;
  }
  if (computed.opacity !== "" && Number(computed.opacity) === 0) {
    return false;
  }
  return true;
}

/**
 * 检测当前页面字幕入口与面板状态。
 *
 * 只读 DOM，不发网络请求，不改动播放器；找不到入口时如实说明，供 UI
 * 引导用户改走上传路径。
 */
export function detectSubtitleAvailability(
  root: ParentNode = document,
): SubtitleAvailability {
  const entry = findAny(root, SUBTITLE_ENTRY_SELECTORS);
  const panel = findAny(root, SUBTITLE_PANEL_SELECTORS);
  const panelVisible = isElementVisible(panel);

  if (!entry) {
    return {
      entryVisible: false,
      panelVisible: false,
      reason: "button_not_found",
      message: "页面没有检测到字幕入口。若该视频有字幕，也可以上传 SRT/VTT 继续。",
    };
  }
  if (panelVisible) {
    return {
      entryVisible: true,
      panelVisible: true,
      reason: "button_found_panel_open",
      message: "检测到字幕入口且字幕面板已打开。",
    };
  }
  return {
    entryVisible: true,
    panelVisible: false,
    reason: "button_found_panel_closed",
    message: panel
      ? "检测到字幕入口，但字幕面板当前是隐藏状态；可以在播放器里开启字幕确认内容。"
      : "检测到字幕入口，但字幕面板未打开；可以先在播放器里开启字幕确认内容。",
  };
}

/**
 * 解析 B 站字幕列表响应，只返回可用的字幕条目元数据。
 *
 * 不下载字幕正文，也不构造 quality 报告——那需要真实片段。
 */
export function listBilibiliSubtitles(
  response: BilibiliSubtitleListResponse,
): BilibiliSubtitleItem[] {
  if (response.code !== 0) {
    return [];
  }
  const items = response.data?.subtitle?.subtitles;
  return Array.isArray(items) ? items.filter((item) => Boolean(item?.url)) : [];
}

/**
 * 预留：按 BV + CID 拉取字幕列表。
 *
 * 现在返回 null 并在调用侧显示“暂不支持自动获取”。只有 TV-02 补齐 CID
 * 获取后，才允许在这里真正请求 B 站接口。
 */
export async function fetchBilibiliSubtitleList(
  _bvid: string,
  _cid: string,
): Promise<BilibiliSubtitleItem[] | null> {
  return null;
}
