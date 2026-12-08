import { useEffect, useRef, useState } from "react";

import { CheckIcon, LightIcon, SparkIcon, ToolIcon, VideoIcon } from "./icons";

interface ReplayEvent {
  kind: "read" | "subtitle" | "think" | "act" | "find" | "done";
  label: string;
  text: string;
  meta: string;
}

const EVENTS: ReplayEvent[] = [
  {
    kind: "read",
    label: "识别",
    text: "BV1xx411c7mD 第 2 P · 标题与时长已保存",
    meta: "0.4s",
  },
  {
    kind: "subtitle",
    label: "字幕",
    text: "读取可见字幕 214 段，起止时间直接取自字幕",
    meta: "214 段",
  },
  {
    kind: "think",
    label: "思考",
    text: "这节在讲三次握手，先按讲者的转折切章节",
    meta: "模型",
  },
  {
    kind: "act",
    label: "生成",
    text: "6 段章节 · 9 张卡片，每张都绑定了一段片段",
    meta: "6 / 9",
  },
  {
    kind: "find",
    label: "校验",
    text: "丢弃 1 张找不到出处的卡片，不留没有证据的结论",
    meta: "−1",
  },
  {
    kind: "done",
    label: "完成",
    text: "速览、章节、卡片已就绪，点时间就能跳回原画面",
    meta: "14.2s",
  },
];

const ICONS = {
  read: VideoIcon,
  subtitle: VideoIcon,
  think: SparkIcon,
  act: ToolIcon,
  find: LightIcon,
  done: CheckIcon,
} as const;

/**
 * 解析回放：把一次解析的过程按事件逐条放出来，播完停一会儿再循环。
 * 只在组件内部 setState，不影响页面其它部分；减少动态效果时直接全部显示。
 */
export function ReplayCard() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = useState(1);
  const [reduced, setReduced] = useState(false);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // 卡片滚出视口就停表，避免整页都在为它重渲染。
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: "120px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (reduced) {
      setShown(EVENTS.length);
      return;
    }
    if (!visible) {
      return;
    }
    const timer = window.setTimeout(
      () => setShown((value) => (value >= EVENTS.length ? 1 : value + 1)),
      shown >= EVENTS.length ? 3200 : 1500,
    );
    return () => window.clearTimeout(timer);
  }, [shown, reduced, visible]);

  const progress = shown / EVENTS.length;

  return (
    <div className="replay" ref={ref} aria-label="解析过程回放（示意）">
      <header className="replay-head">
        <span className="replay-pill">
          <span className="replay-dot" aria-hidden="true" />
          解析回放
        </span>
        <span className="replay-title">计算机网络 · 第 2 P</span>
        <span className="replay-count mono">
          {shown}/{EVENTS.length} 步
        </span>
      </header>

      <ol className="replay-list">
        {EVENTS.map((event, index) => {
          const Icon = ICONS[event.kind];
          const live = index < shown;
          return (
            <li
              key={event.label + event.text}
              className={`replay-row${live ? " is-in" : ""}${index === shown - 1 ? " is-last" : ""}`}
            >
              <span className={`replay-icon is-${event.kind}`} aria-hidden="true">
                <Icon />
              </span>
              <span className="replay-body">
                <span className="replay-label">
                  {event.label}
                  <span className="replay-meta mono">{event.meta}</span>
                </span>
                <span className="replay-text">{event.text}</span>
              </span>
            </li>
          );
        })}
      </ol>

      <footer className="replay-foot">
        <span className="replay-bar" aria-hidden="true">
          <i style={{ transform: `scaleX(${progress.toFixed(3)})` }} />
        </span>
        <span className="replay-note">{reduced ? "已按系统设置静止" : "循环播放"}</span>
      </footer>
    </div>
  );
}
