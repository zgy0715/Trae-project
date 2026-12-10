import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { WebUser } from "../api";
import {
  CONTEXT_RANGE,
  EVIDENCE_RANGE,
  fitWidth,
  readLayout,
  writeLayout,
  type LayoutPrefs,
} from "../lib/layout";
import { useMediaQuery } from "../lib/use-media-query";
import { preloadRoute, type PageModuleName } from "../route-modules";
import { Link, routeKey, type Route } from "../router";
import { AccountMenu } from "./AccountMenu";
import { EvidencePanel } from "./EvidencePanel";
import { PanelIcon } from "./icons";
import { Rail } from "./Rail";
import { ReadingWidthToggle } from "./ReadingWidthToggle";
import { ResizableSplit } from "./ResizableSplit";

const NAV_NAMES: PageModuleName[] = [
  "library",
  "video",
  "knowledge",
  "knowledge_detail",
  "cards",
  "search",
  "jobs",
  "settings",
];

function routeLabel(route: Route): string {
  switch (route.name) {
    case "library":
      return "视频库";
    case "video":
      return "视频详情";
    case "knowledge":
      return "知识库";
    case "knowledge_detail":
      return "知识库工作区";
    case "cards":
      return "卡片库";
    case "search":
      return "字幕检索";
    case "jobs":
      return "解析队列";
    case "settings":
      return "设置";
    default:
      return "控制台";
  }
}

interface AppShellProps {
  user: WebUser;
  route: Route;
  onLogout: () => void;
  contextPanel?: ReactNode;
  evidencePanel?: ReactNode;
  children: ReactNode;
}

/**
 * 四区工作区：rail + 可调上下文栏 + 主画布 + 可调证据栏。
 * 栏宽与阅读宽度写进 knowflow.layout.v1；窗口变窄只影响显示，不改用户设置。
 */
export function AppShell({
  user,
  route,
  onLogout,
  contextPanel,
  evidencePanel,
  children,
}: AppShellProps) {
  const [prefs, setPrefs] = useState<LayoutPrefs>(() => readLayout());
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const key = routeKey(route);
  const overlayEvidence = useMediaQuery("(max-width: 1280px)");
  const overlayContext = useMediaQuery("(max-width: 1024px)");
  const compact = useMediaQuery("(max-width: 767px)");

  useEffect(() => {
    const handleResize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [key]);

  // 进入工作区后短暂延迟预热各页 chunk，避免第一次点击还要等模块下载。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const name of NAV_NAMES) {
        preloadRoute(name);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, []);

  const update = useCallback((patch: Partial<LayoutPrefs>) => {
    setPrefs((previous) => {
      const next = { ...previous, ...patch };
      writeLayout(next);
      return next;
    });
  }, []);

  const hasContext = Boolean(contextPanel);
  const evidenceOpen = prefs.evidenceOpen;
  const contextWidth = fitWidth(prefs.context, viewport, CONTEXT_RANGE);
  const evidenceWidth = fitWidth(prefs.evidence, viewport, EVIDENCE_RANGE);

  useEffect(() => {
    if (!evidenceOpen || !overlayEvidence) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        update({ evidenceOpen: false });
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [evidenceOpen, overlayEvidence, update]);

  const style = {
    "--context-w": `${contextWidth}px`,
    "--evidence-w": `${evidenceWidth}px`,
  } as CSSProperties;

  return (
    <div
      className="app-shell"
      data-context={hasContext ? "open" : "none"}
      data-evidence={evidenceOpen ? "open" : "closed"}
      style={style}
    >
      <Rail route={route} user={user} onLogout={onLogout} />

      <header className="topbar app-topbar">
        <div className="topbar-inner">
          <nav className="topbar-crumbs" aria-label="位置">
            <Link to="/">KnowFlow</Link>
            <span className="topbar-sep" aria-hidden="true">
              /
            </span>
            <span className="topbar-here">{routeLabel(route)}</span>
          </nav>

          <div className="topbar-actions">
            <ReadingWidthToggle
              value={prefs.reading}
              onChange={(reading) => update({ reading })}
            />
            <button
              type="button"
              className={`icon-btn${evidenceOpen ? " is-on" : ""}`}
              aria-pressed={evidenceOpen}
              aria-label={evidenceOpen ? "收起证据栏" : "展开证据栏"}
              title={evidenceOpen ? "收起证据栏" : "展开证据栏"}
              onClick={() => update({ evidenceOpen: !evidenceOpen })}
            >
              <PanelIcon />
            </button>
            <span className="topbar-user">{user.username}</span>
            {compact && <AccountMenu user={user} onLogout={onLogout} />}
          </div>
        </div>
      </header>

      {hasContext && <aside className="app-context">{contextPanel}</aside>}
      {hasContext && !overlayContext && (
        <ResizableSplit
          side="context"
          value={contextWidth}
          range={CONTEXT_RANGE}
          onChange={(context) => update({ context })}
        />
      )}

      <main className="console-main app-main" data-reading={prefs.reading}>
        <div className="console-inner">{children}</div>
      </main>

      {evidenceOpen && !overlayEvidence && (
        <ResizableSplit
          side="evidence"
          value={evidenceWidth}
          range={EVIDENCE_RANGE}
          onChange={(evidence) => update({ evidence })}
        />
      )}
      {evidenceOpen && (
        <aside className="app-evidence">
          <EvidencePanel onClose={() => update({ evidenceOpen: false })}>
            {evidencePanel}
          </EvidencePanel>
        </aside>
      )}
      {evidenceOpen && overlayEvidence && (
        <button
          type="button"
          className="app-veil"
          aria-label="收起证据栏"
          onClick={() => update({ evidenceOpen: false })}
        />
      )}
    </div>
  );
}
