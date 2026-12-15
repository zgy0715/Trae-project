import { motion, useReducedMotion } from "motion/react";

import { THEMES, useTheme, type ThemeKey } from "../lib/theme";
import { cn } from "../lib/utils";

export function ThemeSwitcher({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const reduce = useReducedMotion();
  return (
    <div className={cn("inline-flex shrink-0 items-center", className)}>
      <div
        className="hidden shrink-0 items-center gap-1 rounded-full border border-border bg-secondary/60 p-1 sm:inline-flex"
        role="radiogroup"
        aria-label="设计主题"
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
            return;
          }
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
          );
          if (buttons.length === 0) return;
          event.preventDefault();
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
          const next = (current + step + buttons.length) % buttons.length;
          buttons[next]?.focus();
          buttons[next]?.click();
        }}
      >
        {THEMES.map((item) => {
          const active = theme === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="radio"
              aria-checked={active}
              title={`${item.label} · ${item.hint}`}
              onClick={() => setTheme(item.key)}
              className={cn(
                "relative inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="theme-active"
                  className="absolute inset-0 rounded-full bg-card shadow-sm"
                  transition={
                    reduce
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 520, damping: 38 }
                  }
                />
              )}
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </div>
      <label className="inline-flex items-center sm:hidden">
        <span className="sr-only">设计主题</span>
        <select
          className="h-9 rounded-full border border-border bg-secondary/60 px-3 text-[11px] font-medium text-foreground"
          aria-label="设计主题"
          value={theme}
          onChange={(event) => setTheme(event.target.value as ThemeKey)}
        >
          {THEMES.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}