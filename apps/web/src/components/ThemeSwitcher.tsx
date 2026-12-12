import { motion, useReducedMotion } from "motion/react";

import { THEMES, useTheme } from "../lib/theme";
import { cn } from "../lib/utils";

export function ThemeSwitcher({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const reduce = useReducedMotion();
  return (
    <div
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 p-1",
        className,
      )}
      role="radiogroup"
      aria-label="设计主题"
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
              "relative inline-flex items-center rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors",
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
  );
}