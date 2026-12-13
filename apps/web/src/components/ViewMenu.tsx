import {
  BookOpen,
  Check,
  Palette,
  PanelLeft,
  PanelRight,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { THEMES, useTheme } from "../lib/theme";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

interface ViewMenuProps {
  railExpanded: boolean;
  contextProvided: boolean;
  contextOpen: boolean;
  evidenceProvided: boolean;
  evidenceOpen: boolean;
  onToggleRail: () => void;
  onToggleContext: () => void;
  onToggleEvidence: () => void;
}

interface ItemProps {
  icon: typeof PanelLeft;
  label: string;
  value: string;
  onClick: () => void;
  active?: boolean;
}

function Item({ icon: Icon, label, value, onClick, active }: ItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-secondary"
    >
      <Icon size={15} className="text-muted-foreground" aria-hidden="true" />
      <span className="flex-1 text-foreground">{label}</span>
      <span className="text-xs text-muted-foreground">{value}</span>
      {active && <Check size={13} className="text-primary" aria-hidden="true" />}
    </button>
  );
}

/** 把侧栏/上下文/证据/阅读宽度收进一个带文字的菜单，避免一排相似图标。 */
export function ViewMenu(props: ViewMenuProps) {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = (current + step + items.length) % items.length;
    items[next]?.focus();
  };

  const run = (action: () => void) => {
    action();
    setOpen(false);
  };

  return (
    <div
      className="relative"
      ref={rootRef}
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const items = Array.from(
          rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menu"] button') ?? [],
        );
        if (items.length === 0) return;
        event.preventDefault();
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = (current + step + items.length) % items.length;
        items[next]?.focus();
      }}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        className="gap-1.5 px-2.5 text-xs"
        onClick={() => setOpen((value) => !value)}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        视图
      </Button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="视图设置"
          onKeyDown={onMenuKeyDown}
          className={cn(
            "absolute right-0 top-[calc(100%+0.5rem)] z-[70] w-60 rounded-xl border border-border bg-card p-1.5 shadow-xl",
            "animate-in fade-in-0 zoom-in-95",
          )}
        >
          <Item
            icon={PanelLeft}
            label="侧边栏"
            value={props.railExpanded ? "展开" : "收起"}
            active={props.railExpanded}
            onClick={() => run(props.onToggleRail)}
          />
          {props.contextProvided && (
            <Item
              icon={BookOpen}
              label="上下文栏"
              value={props.contextOpen ? "显示" : "隐藏"}
              active={props.contextOpen}
              onClick={() => run(props.onToggleContext)}
            />
          )}
          {props.evidenceProvided && (
            <Item
              icon={PanelRight}
              label="证据栏"
              value={props.evidenceOpen ? "显示" : "隐藏"}
              active={props.evidenceOpen}
              onClick={() => run(props.onToggleEvidence)}
            />
          )}
          <div className="my-1 border-t border-border md:hidden" />
          <p className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground md:hidden">
            主题
          </p>
          <div className="md:hidden">
            {THEMES.map((item) => (
              <Item
                key={item.key}
                icon={Palette}
                label={item.label}
                value={theme === item.key ? "当前" : ""}
                active={theme === item.key}
                onClick={() => run(() => setTheme(item.key))}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}