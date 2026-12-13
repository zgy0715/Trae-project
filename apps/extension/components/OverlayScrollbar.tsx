import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

interface OverlayScrollbarProps {
  scrollRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
}

interface ThumbGeometry {
  height: number;
  top: number;
}

const THUMB_MIN_HEIGHT = 28;
const EDGE_INSET = 4;

const trackStyle: CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 4,
  height: 0,
  pointerEvents: "none",
};

const thumbStyle: CSSProperties = {
  position: "absolute",
  top: 0,
  right: EDGE_INSET,
  width: 6,
  borderRadius: 999,
  background: "rgba(14, 17, 22, 0.32)",
  transition: "opacity 160ms ease",
  cursor: "grab",
  touchAction: "none",
};

/** VSCode 式悬浮滚动条：不占布局宽度，滚动或靠近右缘时出现，可拖动。 */
export function OverlayScrollbar({ scrollRef, contentRef }: OverlayScrollbarProps) {
  const [geometry, setGeometry] = useState<ThumbGeometry | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const dragState = useRef<{
    startY: number;
    startScrollTop: number;
    thumbHeight: number;
  } | null>(null);

  useEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) {
      return;
    }

    const update = () => {
      const viewport = element.clientHeight;
      const total = element.scrollHeight;
      if (total <= viewport + 1) {
        setGeometry(null);
        return;
      }
      const height = Math.max(THUMB_MIN_HEIGHT, (viewport * viewport) / total);
      const travel = Math.max(1, viewport - height - EDGE_INSET * 2);
      const progress = element.scrollTop / Math.max(1, total - viewport);
      setGeometry({
        height,
        top: EDGE_INSET + Math.min(1, Math.max(0, progress)) * travel,
      });
    };

    const scheduleHide = (delay: number) => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
      hideTimer.current = window.setTimeout(() => setVisible(false), delay);
    };

    const show = (delay: number | null) => {
      setVisible(true);
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
      hideTimer.current =
        delay === null ? null : window.setTimeout(() => setVisible(false), delay);
    };

    const onScroll = () => {
      update();
      show(900);
    };
    const onPointerMove = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      if (event.clientX >= rect.right - 18) {
        show(null);
      } else if (hideTimer.current === null) {
        scheduleHide(600);
      }
    };
    const onPointerLeave = () => scheduleHide(300);

    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(content);

    update();
    element.addEventListener("scroll", onScroll, { passive: true });
    element.addEventListener("pointermove", onPointerMove, { passive: true });
    element.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", update);
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
    };
  }, [contentRef, scrollRef]);

  const onThumbPointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const element = scrollRef.current;
    if (!element || !geometry) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragState.current = {
      startY: event.clientY,
      startScrollTop: element.scrollTop,
      thumbHeight: geometry.height,
    };
    setVisible(true);
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
    }
    hideTimer.current = null;
  };

  const onThumbPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const element = scrollRef.current;
    const drag = dragState.current;
    if (!element || !drag) {
      return;
    }
    const travel = Math.max(1, element.clientHeight - drag.thumbHeight - EDGE_INSET * 2);
    const delta = event.clientY - drag.startY;
    element.scrollTop =
      drag.startScrollTop +
      (delta / travel) * Math.max(0, element.scrollHeight - element.clientHeight);
  };

  const endDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (dragState.current === null) {
      return;
    }
    dragState.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    scheduleHideAfterDrag();
  };

  const scheduleHideAfterDrag = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
    }
    hideTimer.current = window.setTimeout(() => setVisible(false), 700);
  };

  if (!geometry) {
    return null;
  }

  return (
    <div style={trackStyle} aria-hidden="true">
      <span
        style={{
          ...thumbStyle,
          height: `${geometry.height}px`,
          transform: `translateY(${geometry.top}px)`,
          opacity: visible ? 1 : 0,
          pointerEvents: visible ? "auto" : "none",
        }}
        onPointerDown={onThumbPointerDown}
        onPointerMove={onThumbPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
    </div>
  );
}