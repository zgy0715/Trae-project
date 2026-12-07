import { useEffect, useRef, useState } from "react";

/** 页面隐藏时暂停的轮询；恢复可见时立即补一次。 */
export function useVisibleInterval(
  callback: () => void,
  delayMs: number,
  enabled: boolean,
): void {
  const saved = useRef(callback);

  useEffect(() => {
    saved.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const tick = () => {
      if (!document.hidden) {
        saved.current();
      }
    };
    const timer = window.setInterval(tick, delayMs);
    const handleVisibility = () => {
      if (!document.hidden) {
        saved.current();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [delayMs, enabled]);
}

/** 分析进行中的每秒时钟，用于展示已用时。 */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  return now;
}
