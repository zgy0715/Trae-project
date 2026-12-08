import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

interface RevealProps {
  children: ReactNode;
  index?: number;
  className?: string;
  /** 进入视口后延迟（毫秒），用于同屏多块的错落。 */
  delay?: number;
}

/**
 * 进入视口时上浮淡入；只触发一次，只动 opacity / transform。
 * 首次挂载即在视口内的元素立即播放，不会出现"闪一下"。
 */
export function Reveal({ children, index = 0, className, delay }: RevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      element.dataset.in = "true";
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute("data-in", "true");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.04, rootMargin: "0px 0px -40px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const style: CSSProperties & Record<string, string | number> = { "--i": index };
  if (delay !== undefined) {
    style.transitionDelay = `${delay}ms`;
  }
  return (
    <div ref={ref} className={className ? `reveal ${className}` : "reveal"} style={style}>
      {children}
    </div>
  );
}
