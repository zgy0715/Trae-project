import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

interface TourStep {
  target: string;
  fallback?: string;
  placement: "right" | "bottom" | "left" | "top";
  title: string;
  body: string;
  /** 点击高亮目标本身（例如导航）后自动进入下一步。 */
  advanceOnClick?: boolean;
}

const STEPS: TourStep[] = [
  {
    target: '[data-tour="rail"]',
    fallback: ".tabbar",
    placement: "right",
    title: "从导航进入各个工作区",
    body: "视频库、知识库、卡片库、对话都在导航里。先从视频库打开一个已解析的视频，看它整理出了什么。",
    advanceOnClick: true,
  },
  {
    target: '[data-tour="search"]',
    placement: "bottom",
    title: "搜字幕原文",
    body: "顶栏搜索会找回具体那句话。点结果直接跳到原视频时间，不用重新翻视频。",
  },
  {
    target: '[data-tour="composer"]',
    placement: "bottom",
    title: "在这里提问或保存视频",
    body: "在首页或对话页选一个知识库提问；也可以直接粘贴 BV 号，把视频先保存下来。",
  },
  {
    target: '[data-tour="shortcuts"]',
    placement: "bottom",
    title: "插件负责读，Web 负责用",
    body: "B 站插件读取字幕并生成带时间的要点；加入知识库后，Web 可以跨视频提问和找回原话。",
  },
  {
    target: '[data-tour="account"]',
    placement: "left",
    title: "随时重开这份指引",
    body: "账号菜单里有使用指引、设置和退出登录。遇到不会用的页面，从这里再打开一次。",
  },
];

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OnboardingTourProps {
  open: boolean;
  onClose: () => void;
}

const POPOVER_WIDTH = 330;
const POPOVER_HEIGHT = 260;
const GAP = 14;
const MARGIN = 16;

function resolveTarget(step: TourStep): HTMLElement | null {
  for (const selector of [step.target, step.fallback]) {
    if (!selector) continue;
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) continue;
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) {
      return element;
    }
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** 跟随真实页面元素的使用指引：高亮目标、滚动和尺寸变化时持续跟踪。 */
export function OnboardingTour({ open, onClose }: OnboardingTourProps) {
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const frame = useRef<number | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      setStep(0);
    }
  }, [open]);

  // 打开时把焦点送进指引；关闭时回到原触发点或账号按钮。
  useEffect(() => {
    if (!open) {
      const previous = previousFocus.current;
      const fallback = document.querySelector<HTMLElement>('[data-tour="account"]');
      if (previous && previous !== document.body && previous.isConnected) {
        previous.focus();
      } else {
        fallback?.focus();
      }
      return;
    }
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = window.requestAnimationFrame(() => {
      popoverRef.current
        ?.querySelector<HTMLButtonElement>(".tour-actions .btn:last-child")
        ?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  // Esc 关闭；Tab 在指引按钮内循环，避免键盘用户掉进背景页面。
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = Array.from(
        popoverRef.current?.querySelectorAll<HTMLButtonElement>(".tour-actions button") ?? [],
      );
      if (buttons.length === 0) return;
      const first = buttons[0]!;
      const last = buttons[buttons.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !popoverRef.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !popoverRef.current?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  // 第 1 步高亮导航：用户点了导航就自动推进，不用再找“下一步”。
  useEffect(() => {
    if (!open) return;
    const current = STEPS[step];
    if (!current?.advanceOnClick) return;
    const target = resolveTarget(current);
    if (!target) return;
    const onClick = (event: MouseEvent) => {
      if (!target.contains(event.target as Node)) return;
      window.setTimeout(() => {
        setStep((value) => Math.min(STEPS.length - 1, value + 1));
      }, 160);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [open, step]);

  const measure = useCallback(() => {
    const current = STEPS[step];
    if (!current) return;
    const target = resolveTarget(current);
    if (!target) {
      setRect(null);
      return;
    }
    const box = target.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) {
      setRect(null);
      return;
    }
    setRect({
      left: clamp(box.left, 0, window.innerWidth),
      top: clamp(box.top, 0, window.innerHeight),
      width: Math.min(box.width, window.innerWidth),
      height: Math.min(box.height, window.innerHeight),
    });
  }, [step]);

  // 切步骤时先把目标滚进视口，再测一次；滚动/缩放时持续跟踪。
  useLayoutEffect(() => {
    if (!open) {
      setRect(null);
      return;
    }
    const current = STEPS[step];
    if (!current) {
      setRect(null);
      return;
    }
    const target = resolveTarget(current);
    if (target) {
      const box = target.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    }
    const run = () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        measure();
      });
    };
    run();
    window.addEventListener("resize", run);
    window.addEventListener("scroll", run, true);
    return () => {
      window.removeEventListener("resize", run);
      window.removeEventListener("scroll", run, true);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [measure, open, step]);

  if (!open) {
    return null;
  }

  const current = STEPS[step] ?? STEPS[0]!;
  const last = step === STEPS.length - 1;
  const popoverWidth = Math.min(POPOVER_WIDTH, window.innerWidth - MARGIN * 2);
  let popoverLeft = (window.innerWidth - popoverWidth) / 2;
  let popoverTop = (window.innerHeight - POPOVER_HEIGHT) / 2;
  if (rect) {
    // 首选位置放不下就自动翻到另一侧，避免手机/窄屏浮层跑出视口。
    let placement = current.placement;
    if (placement === "right" && rect.left + rect.width + GAP + popoverWidth > window.innerWidth - MARGIN) {
      placement = "bottom";
    } else if (placement === "left" && rect.left - GAP - popoverWidth < MARGIN) {
      placement = "bottom";
    }
    if (placement === "bottom" && rect.top + rect.height + GAP + POPOVER_HEIGHT > window.innerHeight - MARGIN) {
      placement = "top";
    } else if (placement === "top" && rect.top - GAP - POPOVER_HEIGHT < MARGIN) {
      placement = "bottom";
    }

    if (placement === "right") {
      popoverLeft = rect.left + rect.width + GAP;
      popoverTop = rect.top + 8;
    } else if (placement === "left") {
      popoverLeft = rect.left - popoverWidth - GAP;
      popoverTop = rect.top + 8;
    } else if (placement === "top") {
      popoverLeft = rect.left + rect.width / 2 - popoverWidth / 2;
      popoverTop = rect.top - POPOVER_HEIGHT - GAP;
    } else {
      popoverLeft = rect.left + rect.width / 2 - popoverWidth / 2;
      popoverTop = rect.top + rect.height + GAP;
    }
    popoverLeft = clamp(popoverLeft, MARGIN, window.innerWidth - popoverWidth - MARGIN);
    popoverTop = clamp(popoverTop, MARGIN, window.innerHeight - POPOVER_HEIGHT - MARGIN);
  }

  return (
    <div className="tour-layer" role="dialog" aria-label="使用指引" aria-modal="true">
      {rect && (
        <div
          className="tour-spotlight"
          style={{
            left: `${rect.left - 4}px`,
            top: `${rect.top - 4}px`,
            width: `${rect.width + 8}px`,
            height: `${rect.height + 8}px`,
          }}
          aria-hidden="true"
        />
      )}
      <div
        ref={popoverRef}
        className="tour-popover"
        style={{ left: `${popoverLeft}px`, top: `${popoverTop}px` }}
        aria-live="polite"
        tabIndex={-1}
      >
        <p className="tour-eyebrow">
          新手指引 · 第 {step + 1} / {STEPS.length} 步
        </p>
        <h3 className="tour-title">{current.title}</h3>
        <p className="tour-body">{current.body}</p>
        <div className="tour-dots" aria-hidden="true">
          {STEPS.map((item, index) => (
            <span key={item.title} className={index === step ? "is-current" : ""} />
          ))}
        </div>
        <div className="tour-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            跳过指引
          </button>
          <span className="spacer" />
          {step > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setStep((value) => Math.max(0, value - 1))}
            >
              上一步
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              if (last) {
                onClose();
              } else {
                setStep((value) => Math.min(STEPS.length - 1, value + 1));
              }
            }}
          >
            {last ? "开始使用" : "下一步"}
          </button>
        </div>
      </div>
    </div>
  );
}