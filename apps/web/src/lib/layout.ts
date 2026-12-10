export type ReadingWidth = "comfortable" | "wide";
export type RailMode = "collapsed" | "expanded";

export interface LayoutPrefs {
  context: number;
  evidence: number;
  evidenceOpen: boolean;
  reading: ReadingWidth;
  rail: RailMode;
}

export interface WidthRange {
  min: number;
  max: number;
  default: number;
}

const STORAGE_KEY = "knowflow.layout.v1";

export const RAIL_WIDTH_COLLAPSED = 64;
export const RAIL_WIDTH_EXPANDED = 200;

export const CONTEXT_RANGE: WidthRange = { min: 240, max: 480, default: 320 };
export const EVIDENCE_RANGE: WidthRange = { min: 300, max: 640, default: 360 };

/** 证据栏默认收起：P0 阶段还没有页面提供证据内容，展开只会挤掉主画布。 */
export const LAYOUT_DEFAULTS: LayoutPrefs = {
  context: CONTEXT_RANGE.default,
  evidence: EVIDENCE_RANGE.default,
  evidenceOpen: false,
  reading: "comfortable",
  rail: "collapsed",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toWidth(raw: unknown, range: WidthRange): number {
  const value = typeof raw === "number" && Number.isFinite(raw) ? raw : range.default;
  return clamp(Math.round(value), range.min, range.max);
}

export function readLayout(): LayoutPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...LAYOUT_DEFAULTS };
    }
    const parsed = JSON.parse(raw) as Partial<LayoutPrefs> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...LAYOUT_DEFAULTS };
    }
    return {
      context: toWidth(parsed.context, CONTEXT_RANGE),
      evidence: toWidth(parsed.evidence, EVIDENCE_RANGE),
      evidenceOpen:
        typeof parsed.evidenceOpen === "boolean"
          ? parsed.evidenceOpen
          : LAYOUT_DEFAULTS.evidenceOpen,
      reading: parsed.reading === "wide" ? "wide" : "comfortable",
      rail: parsed.rail === "expanded" ? "expanded" : "collapsed",
    };
  } catch {
    return { ...LAYOUT_DEFAULTS };
  }
}

export function writeLayout(prefs: LayoutPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 隐私模式或存储被禁用时只影响记忆，不影响当前会话。
  }
}

/** 窗口变窄时按比例收窄显示，不写回存储；窗口恢复后回到用户设置的值。 */
export function fitWidth(
  value: number,
  viewport: number,
  range: WidthRange,
  railWidth: number = RAIL_WIDTH_COLLAPSED,
): number {
  const available = clamp(Math.round((viewport - railWidth) * 0.5), range.min, range.max);
  return Math.min(value, available);
}
