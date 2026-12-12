import { useEffect, useRef, useState } from "react";

interface Thumb {
  height: number;
  top: number;
}

/** VSCode 式页面滚动条：不占布局，滚动时出现，停止后淡出。 */
export function PageScrollbar() {
  const [thumb, setThumb] = useState<Thumb | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    const update = () => {
      const doc = document.documentElement;
      const viewport = window.innerHeight;
      const total = doc.scrollHeight;
      if (total <= viewport + 4) {
        setThumb(null);
        return;
      }
      const height = Math.max(36, (viewport * viewport) / total);
      const maxTop = viewport - height - 8;
      const progress = window.scrollY / Math.max(1, total - viewport);
      setThumb({ height, top: 4 + Math.max(0, Math.min(1, progress)) * maxTop });
    };

    const show = () => {
      setVisible(true);
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
      hideTimer.current = window.setTimeout(() => setVisible(false), 900);
    };

    const onScroll = () => {
      update();
      show();
    };
    const onResize = () => update();
    const onMove = (event: PointerEvent) => {
      if (event.clientX >= window.innerWidth - 18) {
        update();
        setVisible(true);
        if (hideTimer.current !== null) {
          window.clearTimeout(hideTimer.current);
        }
        hideTimer.current = null;
      } else if (hideTimer.current === null) {
        hideTimer.current = window.setTimeout(() => setVisible(false), 500);
      }
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onMove);
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
    };
  }, []);

  if (!thumb) {
    return null;
  }

  return (
    <div
      className={`page-scrollbar${visible ? " is-visible" : ""}`}
      aria-hidden="true"
    >
      <span style={{ height: `${thumb.height}px`, transform: `translateY(${thumb.top}px)` }} />
    </div>
  );
}