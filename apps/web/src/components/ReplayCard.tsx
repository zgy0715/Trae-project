import { useEffect, useRef, useState } from "react";

import { CheckIcon, EyeIcon, SparkIcon, ToolIcon, VideoIcon } from "./icons";

interface ReplayEvent {
  kind: "read" | "think" | "act" | "observe" | "check" | "done";
  label: string;
  tag?: string;
  text: string;
  sub?: string;
  mono?: string;
  meta: string;
}

const EVENTS: ReplayEvent[] = [
  {
    kind: "read",
    label: "开始",
    text: "识别到 BV1xx411c7mD 第 2 P，标题与时长已保存",
    sub: "字幕 214 段 · 时长 45:12",
    meta: "0.4s",
  },
  {
    kind: "think",
    label: "思考",
    tag: "模型",
    text: "先读完整段字幕，按讲者换话题的地方切章节，不按字数硬切。",
    meta: "1.1s",
  },
  {
    kind: "act",
    label: "动作 · 字幕分段",
    tag: "字幕分段",
    text: "214 段合并成 18 个话题段，每段保留原始起止时间。",
    mono: "merge=0.8 · gap=2.4s · segments=214",
    meta: "2.4s",
  },
  {
    kind: "observe",
    label: "观察",
    text: "第 42 段出现「三次握手」，前后三段讲的是同一件事，可以并成一节。",
    meta: "3.0s",
  },
  {
    kind: "check",
    label: "校验",
    text: "丢弃 1 张找不到出处的卡片，留下 9 张能点回原句的。",
    sub: "证据覆盖 9 / 9",
    meta: "5.6s",
  },
  {
    kind: "done",
    label: "完成",
    text: "6 段章节 · 9 张卡片已就绪，点时间就回到原画面。",
    meta: "14.2s",
  },
];

const ICONS = {
  read: VideoIcon,
  think: SparkIcon,
  act: ToolIcon,
  observe: EyeIcon,
  check: CheckIcon,
  done: CheckIcon,
} as const;

/**
 * 解析回放：把一次解析的过程按事件逐条放出来，播完停一会儿再循环。
 * 只在组件内部 setState；滚出视口停表；减少动态效果时全部直接显示。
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
      shown >= EVENTS.length ? 2400 : 1250,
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
        <span className="replay-count mono">{shown}/{EVENTS.length} 步</span>
      </header>

      <ol className="replay-list">
        {EVENTS.map((event, index) => {
          const Icon = ICONS[event.kind];
          const live = index < shown;
          return (
            <li
              key={event.label + event.text}
              className={"replay-row" + (live ? " is-in" : "") + (index === shown - 1 ? " is-last" : "")}
            >
              <span className={"replay-icon is-" + event.kind} aria-hidden="true">
                <Icon />
              </span>
              <span className="replay-body">
                <span className="replay-label">
                  {event.label}
                  {event.tag ? <span className="replay-tag mono">{event.tag}</span> : null}
                  <span className="replay-meta mono">{event.meta}</span>
                </span>
                <span className="replay-text">{event.text}</span>
                {event.sub ? <span className="replay-sub">{event.sub}</span> : null}
                {event.mono ? <span className="replay-code mono">{event.mono}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>

      <footer className="replay-foot">
        <span className="replay-bar" aria-hidden="true">
          <i style={{ transform: `scaleX(${progress.toFixed(3)})` }} />
        </span>
        <span className="replay-note">1 视频 / 6 步</span>
        <span className="replay-note is-right">
          {reduced ? "已按系统设置静止" : "循环播放"}
        </span>
      </footer>
    </div>
  );
}
