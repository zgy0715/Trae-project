import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ArrowIcon } from "./icons";

interface HScrollProps {
  children: ReactNode;
  ariaLabel: string;
  /** 每屏滚动的卡片数，触控板横向滑动始终可用。 */
  step?: number;
}

/**
 * 横向滚动轨道：scroll-snap 对齐、隐藏滚动条、两端箭头。
 * 箭头只是给鼠标用户的快捷方式，滑动与键盘 Tab 仍然可用。
 */
export function HScroll({ children, ariaLabel, step = 1 }: HScrollProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: true });

  const measure = useCallback(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const max = element.scrollWidth - element.clientWidth;
    setEdges({
      left: element.scrollLeft > 4,
      right: element.scrollLeft < max - 4,
    });
  }, []);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    return () => {
      element.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  const scrollBy = (direction: 1 | -1) => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const card = element.querySelector<HTMLElement>(":scope > *");
    const distance = (card?.offsetWidth ?? 320) + 16;
    element.scrollBy({ left: direction * distance * step, behavior: "smooth" });
  };

  return (
    <div className="hs">
      <div className="hscroll" ref={ref} role="group" aria-label={ariaLabel} tabIndex={0}>
        {children}
      </div>
      <div className="hs-nav" aria-hidden={edges.left && edges.right ? "true" : undefined}>
        <button
          type="button"
          className="rail-arrow"
          onClick={() => scrollBy(-1)}
          disabled={!edges.left}
          aria-label="向左查看更多"
        >
          <ArrowIcon className="is-flip" />
        </button>
        <button
          type="button"
          className="rail-arrow"
          onClick={() => scrollBy(1)}
          disabled={!edges.right}
          aria-label="向右查看更多"
        >
          <ArrowIcon />
        </button>
      </div>
    </div>
  );
}
