import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";

import type { WidthRange } from "../lib/layout";

interface ResizableSplitProps {
  side: "context" | "evidence";
  value: number;
  range: WidthRange;
  onChange: (next: number) => void;
}

const STEP = 16;
const COARSE_STEP = 64;

function clamp(value: number, range: WidthRange): number {
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/**
 * 栏宽拖手：拖动实时改宽、双击回默认、方向键微调、Home/End 到两端。
 * 左侧栏向右拖变宽，右侧栏向左拖变宽。
 */
export function ResizableSplit({ side, value, range, onChange }: ResizableSplitProps) {
  const drag = useRef<{ startX: number; startValue: number } | null>(null);

  useEffect(() => {
    return () => {
      document.body.classList.remove("is-resizing");
    };
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startValue: value };
    document.body.classList.add("is-resizing");
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return;
    }
    const delta = event.clientX - drag.current.startX;
    const next = side === "context" ? drag.current.startValue + delta : drag.current.startValue - delta;
    onChange(clamp(next, range));
  };

  const stopDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return;
    }
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    document.body.classList.remove("is-resizing");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? COARSE_STEP : STEP;
    const grow = side === "context" ? 1 : -1;
    let next: number | null = null;
    if (event.key === "ArrowRight") {
      next = value + step * grow;
    } else if (event.key === "ArrowLeft") {
      next = value - step * grow;
    } else if (event.key === "Home") {
      next = range.min;
    } else if (event.key === "End") {
      next = range.max;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    onChange(clamp(next, range));
  };

  return (
    <div
      className="split"
      data-side={side}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "context" ? "调整上下文栏宽度" : "调整证据栏宽度"}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      onDoubleClick={() => onChange(range.default)}
      onKeyDown={handleKeyDown}
    />
  );
}
