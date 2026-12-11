import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { WebUser } from "../api";
import {
  CONTEXT_RANGE,
  EVIDENCE_RANGE,
  RAIL_WIDTH_COLLAPSED,
  RAIL_WIDTH_EXPANDED,
  fitWidth,
  readLayout,
  writeLayout,
  type LayoutPrefs,
} from "../lib/layout";
import { PanelProvider, type PanelApi, type PanelSide } from "../lib/panels";
import { useMediaQuery } from "../lib/use-media-query";
import { preloadRoute, type PageModuleName } from "../route-modules";
import { Link, routeKey, type Route } from "../router";
import { AccountMenu } from "./AccountMenu";
import { GlobalSearch } from "./GlobalSearch";
import { CloseIcon, ContextIcon, PanelIcon, SidebarIcon } from "./icons";
import { Rail } from "./Rail";
import { ReadingWidthToggle } from "./ReadingWidthToggle";
import { ResizableSplit } from "./ResizableSplit";

const NAV_NAMES: PageModuleName[] = [
  "home",
  "library",
  "video",
  "knowledge",
  "knowledge_detail",
  "cards",
  "jobs",
  "settings",
];

function routeLabel(route: Route): string {
  switch (route.name) {
    case "landing":
      return "首页";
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
    case "conversations":
    case "conversation":
      return "对话";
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
  children: ReactNode;
}

/**
 * 四区工作区：rail + 可调上下文栏 + 主画布 + 可调证据栏。
 * 栏宽、侧栏模式与阅读宽度写进 knowflow.layout.v1；窗口变窄只影响显示，不改用户设置。
 * 页面通过 <PanelSlot> 把内容送进两侧栏。
 */
export function AppShell({ user, route, onLogout, children }: AppShellProps) {
  const [prefs, setPrefs] = useState<LayoutPrefs>(() => readLayout());
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [provided, setProvided] = useState({ context: false, evidence: false });
  const [contextOpen, setContextOpen] = useState(true);
  const [contextTarget, setContextTarget] = useState<HTMLElement | null>(null);
  const [evidenceTarget, setEvidenceTarget] = useState<HTMLElement | null>(null);
  const key = routeKey(route);
  const overlayEvidence = useMediaQuery("(max-width: 1280px)");
  const overlayContext = useMediaQuery("(max-width: 1024px)");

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

  // 窄屏下上下文栏是覆盖式抽屉，默认收起，避免一进页面就盖住主画布。
  useEffect(() => {
    setContextOpen(!overlayContext);
  }, [overlayContext]);

  const update = useCallback((patch: Partial<LayoutPrefs>) => {
    setPrefs((previous) => {
      const next = { ...previous, ...patch };
      writeLayout(next);
      return next;
    });
  }, []);

  const register = useCallback((side: PanelSide, value: boolean) => {
    setProvided((previous) => (previous[side] === value ? previous : { ...previous, [side]: value }));
  }, []);

  const openEvidence = useCallback(() => update({ evidenceOpen: true }), [update]);
  const closeEvidence = useCallback(() => update({ evidenceOpen: false }), [update]);

  // 窄屏证据栏是整屏抽屉；切页时收起，避免上一页的展开状态盖住新页面。
  const lastEvidenceRoute = useRef<string | null>(null);
  useEffect(() => {
    const changed = lastEvidenceRoute.current !== key;
    lastEvidenceRoute.current = key;
    if (changed && overlayEvidence && prefs.evidenceOpen) {
      closeEvidence();
    }
  }, [key, overlayEvidence, prefs.evidenceOpen, closeEvidence]);

  const railExpanded = prefs.rail === "expanded";
  const railWidth = railExpanded ? RAIL_WIDTH_EXPANDED : RAIL_WIDTH_COLLAPSED;
  const contextVisible = provided.context && contextOpen;
  // 证据栏只属于提供 PanelSlot 的页面：任务、设置等页面不能残留一块空栏。
  const evidenceVisible = provided.evidence && prefs.evidenceOpen;
  const contextWidth = fitWidth(prefs.context, viewport, CONTEXT_RANGE, railWidth);
  const evidenceWidth = fitWidth(prefs.evidence, viewport, EVIDENCE_RANGE, railWidth);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (document.querySelector("dialog[open]")) {
        return;
      }
      if (overlayEvidence && evidenceVisible) {
        closeEvidence();
      }
      if (overlayContext && contextVisible) {
        setContextOpen(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [overlayContext, overlayEvidence, contextVisible, evidenceVisible, closeEvidence]);

  const panels = useMemo<PanelApi>(
    () => ({
      contextTarget,
      evidenceTarget,
      hasContext: provided.context,
      hasEvidence: provided.evidence,
      contextOpen,
      evidenceOpen: evidenceVisible,
      register,
      setContextOpen,
      openEvidence,
      closeEvidence,
    }),
    [
      contextTarget,
      evidenceTarget,
      provided.context,
      provided.evidence,
      contextOpen,
      evidenceVisible,
      register,
      openEvidence,
      closeEvidence,
    ],
  );

  const style = {
    "--rail-w": `${railWidth}px`,
    "--context-w": `${contextWidth}px`,
    "--evidence-w": `${evidenceWidth}px`,
  } as CSSProperties;

  const showVeil = (overlayContext && contextVisible) || (overlayEvidence && evidenceVisible);

  return (
    <PanelProvider value={panels}>
      <div
        className="app-shell"
        data-route={route.name}
        data-rail={prefs.rail}
        data-context={contextVisible ? "open" : "none"}
        data-evidence={evidenceVisible ? "open" : "closed"}
        style={style}
      >
        <Rail route={route} user={user} onLogout={onLogout} expanded={railExpanded} />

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
              <GlobalSearch />
              <button
                type="button"
                className={`icon-btn${railExpanded ? " is-on" : ""}`}
                aria-pressed={railExpanded}
                aria-label={railExpanded ? "收起侧栏" : "展开侧栏"}
                title={railExpanded ? "收起侧栏" : "展开侧栏"}
                onClick={() => update({ rail: railExpanded ? "collapsed" : "expanded" })}
              >
                <SidebarIcon />
              </button>
              {provided.context && (
                <button
                  type="button"
                  className={`icon-btn${contextVisible ? " is-on" : ""}`}
                  aria-pressed={contextVisible}
                  aria-label={contextVisible ? "收起上下文栏" : "展开上下文栏"}
                  title={contextVisible ? "收起上下文栏" : "展开上下文栏"}
                  onClick={() => setContextOpen((value) => !value)}
                >
                  <ContextIcon />
                </button>
              )}
              <ReadingWidthToggle
                value={prefs.reading}
                onChange={(reading) => update({ reading })}
              />
              {provided.evidence && (
                <button
                  type="button"
                  className={`icon-btn${evidenceVisible ? " is-on" : ""}`}
                  aria-pressed={evidenceVisible}
                  aria-label={evidenceVisible ? "收起证据栏" : "展开证据栏"}
                  title={evidenceVisible ? "收起证据栏" : "展开证据栏"}
                  onClick={() => (evidenceVisible ? closeEvidence() : openEvidence())}
                >
                  <PanelIcon />
                </button>
              )}
              <Link className="topbar-intro" to="/?landing=1">
                产品介绍
              </Link>
              <span className="topbar-user">{user.username}</span>
              <AccountMenu user={user} onLogout={onLogout} />
            </div>
          </div>
        </header>

        <aside
          className="app-context"
          data-open={contextVisible}
          ref={setContextTarget}
          aria-label="上下文栏"
        />

        {contextVisible && !overlayContext && (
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

        {evidenceVisible && !overlayEvidence && (
          <ResizableSplit
            side="evidence"
            value={evidenceWidth}
            range={EVIDENCE_RANGE}
            onChange={(evidence) => update({ evidence })}
          />
        )}

        <aside
          className="app-evidence"
          data-open={evidenceVisible}
          ref={setEvidenceTarget}
          aria-label="证据栏"
        >
          <div className="ev-head">
            <p className="ev-title">证据</p>
            <button
              type="button"
              className="icon-btn"
              aria-label="收起证据栏"
              onClick={closeEvidence}
            >
              <CloseIcon />
            </button>
          </div>
        </aside>

        {showVeil && (
          <button
            type="button"
            className="app-veil"
            aria-label="关闭抽屉"
            onClick={() => {
              if (overlayContext && contextVisible) {
                setContextOpen(false);
              }
              if (overlayEvidence && evidenceVisible) {
                closeEvidence();
              }
            }}
          />
        )}
      </div>
    </PanelProvider>
  );
}
