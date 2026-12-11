import { useEffect, useRef } from "react";

interface BackdropProps {
  /** 局部背景（absolute）还是整页背景（fixed）。 */
  local?: boolean;
}

/**
 * 背景光：随滚动位移，并叠加一层 30s 级 CSS 慢漂移。
 * 滚动只写 transform，由 rAF 节流；滚出首屏后停止更新。
 * 减少动态效果时整层静止。
 */
export function Backdrop({ local = false }: BackdropProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || local) {
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      return;
    }

    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      if (y > window.innerHeight * 1.6) {
        element.style.opacity = "0";
        return;
      }
      element.style.opacity = String(Math.max(0, 1 - y / (window.innerHeight * 1.6)));
      element.style.setProperty("--shift", `${Math.round(y * 0.12)}px`);
    };
    const onScroll = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, [local]);

  return (
    <div className={local ? "backdrop is-local" : "backdrop"} aria-hidden="true" ref={ref}>
      <span className="backdrop-glow is-a" />
      <span className="backdrop-glow is-b" />
      <span className="backdrop-grid" />
    </div>
  );
}
