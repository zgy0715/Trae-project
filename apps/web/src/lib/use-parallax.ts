import { useEffect, useRef, type RefObject } from "react";

/**
 * 视差：把容器内 [data-parallax="<比率>"] 元素的滚动偏移写入 --py。
 * 只在容器附近有滚动变化时计算，rAF 合并，不读布局属性的次数超过一次。
 * 系统开启"减少动态效果"时直接跳过。
 */
export function useParallax<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) {
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const targets = Array.from(
      root.querySelectorAll<HTMLElement>("[data-parallax]"),
    ).map((element) => ({
      element,
      rate: Number(element.dataset.parallax) || 0.2,
    }));
    if (targets.length === 0) {
      return;
    }

    let frame = 0;
    const update = () => {
      frame = 0;
      const offset = window.scrollY - root.offsetTop;
      const limited = Math.max(-1.5 * window.innerHeight, Math.min(offset, window.innerHeight));
      for (const target of targets) {
        target.element.style.setProperty("--py", (limited * target.rate).toFixed(2));
      }
    };
    const onScroll = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(update);
      }
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, []);

  return ref;
}
