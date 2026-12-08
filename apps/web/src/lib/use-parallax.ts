import { useEffect, useRef, type RefObject } from "react";

/**
 * 视差：把容器内 [data-parallax="<比率>"] 元素的滚动偏移写入 --py。
 * 只在容器与视口相交时计算；离开视口后停止，避免整页滚动都在跑 rAF。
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
    let visible = true;

    const update = () => {
      frame = 0;
      if (!visible) {
        return;
      }
      const offset = window.scrollY - root.offsetTop;
      if (offset > window.innerHeight * 1.2) {
        return;
      }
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

    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (visible) {
          onScroll();
        }
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(root);

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, []);

  return ref;
}
