import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemeKey = "paper" | "mono" | "forest";

export const THEMES: { key: ThemeKey; label: string; hint: string }[] = [
  { key: "paper", label: "纸白", hint: "暖纸、陶土橙、衬线标题" },
  { key: "mono", label: "极简", hint: "纯白纯黑、等宽标题、锐利圆角" },
  { key: "forest", label: "森林", hint: "深绿黑、翡翠强调、暗色阅读" },
];

const STORAGE_KEY = "knowflow.theme";

interface ThemeApi {
  theme: ThemeKey;
  setTheme: (theme: ThemeKey) => void;
}

const ThemeContext = createContext<ThemeApi | null>(null);

function readTheme(): ThemeKey {
  const current = document.documentElement.dataset.theme;
  if (current === "paper" || current === "mono" || current === "forest") {
    return current;
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "paper" || saved === "mono" || saved === "forest") {
      return saved;
    }
  } catch {
    // 隐私模式下 localStorage 不可用时使用默认主题。
  }
  return "paper";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeKey>(readTheme);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // 只影响记忆，不影响当前会话。
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute(
      "content",
      theme === "forest" ? "#07130e" : theme === "mono" ? "#ffffff" : "#f7f3eb",
    );
  }, [theme]);

  const setTheme = (next: ThemeKey) => {
    if (next === theme) {
      return;
    }
    const root = document.documentElement;
    root.classList.add("theme-transitioning");
    setThemeState(next);
    window.setTimeout(() => root.classList.remove("theme-transitioning"), 280);
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeApi {
  const api = useContext(ThemeContext);
  if (!api) {
    throw new Error("useTheme 只能在 ThemeProvider 内使用");
  }
  return api;
}