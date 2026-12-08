import { useEffect, useRef } from "react";

interface BackdropProps {
  /** warm 用于需要更强暖光的段落；全站都不使用黑色底。 */
  tone?: "light" | "warm";
  /** 段落内局部背景（absolute）还是整页背景（fixed）。 */
  local?: boolean;
}

/**
 * 会呼吸的背景：三束暖光缓慢漂移 + 颗粒。
 * 纯 CSS 动画，只动 transform；滚过首屏后自动暂停，避免整页都在合成。
 * 减少动态效果时整层静止。
 */
export function Backdrop({ tone = "light", local = false }: BackdropProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || local) {
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      element.classList.toggle("is-paused", window.scrollY > window.innerHeight * 1.2);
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

  const className = [
    "backdrop",
    tone === "warm" ? "is-warm" : "",
    local ? "is-local" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} aria-hidden="true" ref={ref}>
      <span className="backdrop-glow is-a" />
      <span className="backdrop-glow is-b" />
      <span className="backdrop-glow is-c" />
      <span className="backdrop-grain" />
    </div>
  );
}
