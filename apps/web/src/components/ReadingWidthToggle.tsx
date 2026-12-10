import type { ReadingWidth } from "../lib/layout";
import { ReadingIcon } from "./icons";

interface ReadingWidthToggleProps {
  value: ReadingWidth;
  onChange: (next: ReadingWidth) => void;
}

/** 舒适 / 宽屏两档阅读宽度，写入 knowflow.layout.v1。 */
export function ReadingWidthToggle({ value, onChange }: ReadingWidthToggleProps) {
  const wide = value === "wide";
  return (
    <button
      type="button"
      className={`icon-btn${wide ? " is-on" : ""}`}
      aria-pressed={wide}
      aria-label={wide ? "切换到舒适宽度" : "切换到宽屏"}
      title={wide ? "宽屏：正文占满主画布" : "舒适：正文限制在 72 字宽"}
      onClick={() => onChange(wide ? "comfortable" : "wide")}
    >
      <ReadingIcon />
    </button>
  );
}
