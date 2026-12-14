import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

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

/** 只改根节点令牌，具体颜色由 CSS 变量派生，避免逐节点写内联样式。 */
function applyTheme(root: HTMLElement, theme: ThemeKey): void {
  root.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // 只影响记忆，不影响当前会话。
  }
  // localStorage 可能被禁用或清理；Cookie 作为同源兜底，保证刷新不回退。
  document.cookie = `knowflow_theme=${theme}; path=/; max-age=31536000; samesite=lax`;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute(
    "content",
    theme === "forest" ? "#07130e" : theme === "mono" ? "#ffffff" : "#f7f3eb",
  );
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => unknown;
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeKey>(readTheme);

  useEffect(() => {
    applyTheme(document.documentElement, theme);
  }, [theme]);

  const setTheme = useCallback(
    (next: ThemeKey) => {
      if (next === theme) {
        return;
      }
      const commit = () => {
        const root = document.documentElement;
        // 切换期间压掉各组件自己的颜色过渡，只保留 View Transition 的整页交叉淡入，
        // 否则一次切换会同时启动数百条 CSS transition，主线程被样式重算拖住。
        root.classList.add("theme-switching");
        try {
          // View Transition 回调要求同步完成 DOM 变更，否则截取的还是旧画面。
          flushSync(() => {
            applyTheme(root, next);
            setThemeState(next);
          });
        } finally {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => root.classList.remove("theme-switching"));
          });
        }
      };
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const viewTransition = (document as ViewTransitionDocument).startViewTransition;
      if (!reduce && typeof viewTransition === "function") {
        viewTransition.call(document, commit);
        return;
      }
      commit();
    },
    [theme],
  );

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeApi {
  const api = useContext(ThemeContext);
  if (!api) {
    throw new Error("useTheme 只能在 ThemeProvider 内使用");
  }
  return api;
}
