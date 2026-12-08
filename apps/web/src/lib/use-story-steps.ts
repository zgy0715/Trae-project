import { useEffect, useRef } from "react";

/**
 * 滚动叙事：让 0..n 个 .story-step 里「当前进入视口中线」的那一步高亮。
 * 用 IntersectionObserver 而不是滚动事件，避免逐帧读布局。
 */
export function useStorySteps<T extends HTMLElement>(): React.RefObject<T | null> {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) {
      return;
    }
    const steps = Array.from(root.querySelectorAll<HTMLElement>(".story-step"));
    if (steps.length === 0) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            continue;
          }
          // 任意时刻只点亮最近跨过中线的一步，其余变暗。
          steps.forEach((step) => step.classList.remove("is-current"));
          entry.target.classList.add("is-current");
        }
      },
      { rootMargin: "-42% 0px -42% 0px", threshold: 0 },
    );
    steps.forEach((step) => observer.observe(step));

    // 首屏第一段默认点亮，避免整段灰着。
    steps[0]?.classList.add("is-current");
    return () => observer.disconnect();
  }, []);

  return ref;
}
