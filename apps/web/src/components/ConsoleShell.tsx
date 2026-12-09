import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { WebUser } from "../api";
import { preloadRoute, type PageModuleName } from "../route-modules";
import { Link, navigate, routeKey, type Route } from "../router";
import {
  CardIcon,
  LibraryIcon,
  LogoutIcon,
  SearchIcon,
  SettingsIcon,
  TimelineIcon,
  VideoIcon,
} from "./icons";

const NAV = [
  { to: "/videos", name: "library", label: "视频库", icon: VideoIcon },
  { to: "/knowledge", name: "knowledge", label: "知识库", icon: LibraryIcon },
  { to: "/cards", name: "cards", label: "卡片库", icon: CardIcon },
  { to: "/search", name: "search", label: "字幕检索", icon: SearchIcon },
  { to: "/jobs", name: "jobs", label: "解析队列", icon: TimelineIcon },
  { to: "/settings", name: "settings", label: "设置", icon: SettingsIcon },
] as const;

function isActive(route: Route, name: string): boolean {
  if (name === "library") {
    return route.name === "library" || route.name === "video";
  }
  if (name === "knowledge") {
    return route.name === "knowledge" || route.name === "knowledge_detail";
  }
  return route.name === name;
}

function routeLabel(route: Route): string {
  switch (route.name) {
    case "library":
      return "视频库";
    case "video":
      return "视频详情";
    case "knowledge":
      return "知识库";
    case "knowledge_detail":
      return "知识库详情";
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

interface ConsoleShellProps {
  user: WebUser;
  route: Route;
  onLogout: () => void;
  children: ReactNode;
}

export function ConsoleShell({ user, route, onLogout, children }: ConsoleShellProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);
  const key = routeKey(route);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [key]);

  // 进入控制台后短暂延迟预热各页 chunk，避免第一次点击还要等模块下载。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const item of NAV) {
        preloadRoute(item.name as PageModuleName);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, []);

  // 侧栏选中态用一个滑动的 pill 表达连续移动，而不是每项瞬间变色。
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) {
      return;
    }
    const update = () => {
      const active = nav.querySelector<HTMLElement>(".rail-link.is-active");
      if (!active) {
        setPill(null);
        return;
      }
      const navRect = nav.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      setPill({ top: rect.top - navRect.top, height: rect.height });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [key]);

  return (
    <div className="console">
      <aside className="rail">
        <Link to="/" className="brand" aria-label="KnowFlow 介绍页">
          <span className="brand-mark" aria-hidden="true">
            K
          </span>
          <span className="brand-name">KnowFlow</span>
        </Link>

        <nav className="rail-nav" aria-label="主导航" ref={navRef}>
          {pill && (
            <span
              className="rail-pill"
              aria-hidden="true"
              style={
                {
                  "--pill-y": `${pill.top}px`,
                  "--pill-h": `${pill.height}px`,
                } as CSSProperties
              }
            />
          )}
          {NAV.map((item) => {
            const Icon = item.icon;
            const preload = () => preloadRoute(item.name as PageModuleName);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`rail-link${isActive(route, item.name) ? " is-active" : ""}`}
                onMouseEnter={preload}
                onFocus={preload}
              >
                <Icon />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="rail-foot">
          <p className="rail-note">本地部署 · SQLite 单一事实源</p>
        </div>
      </aside>

      <div className="console-body">
        <header className="topbar">
          <div className="topbar-inner">
            <nav className="topbar-crumbs" aria-label="位置">
              <Link to="/">KnowFlow</Link>
              <span className="topbar-sep" aria-hidden="true">
                /
              </span>
              <span className="topbar-here">{routeLabel(route)}</span>
            </nav>

            <div className="topbar-actions">
              <span className="topbar-user">{user.username}</span>
              <div className="popnav is-end">
                <button
                  type="button"
                  className="avatar-btn"
                  aria-haspopup="true"
                  aria-label="账号菜单"
                >
                  {user.username.slice(0, 1).toUpperCase()}
                </button>
                <div className="popnav-panel is-tight">
                  <button
                    type="button"
                    className="popnav-item"
                    onClick={() => navigate("/settings")}
                  >
                    <span className="popnav-title">
                      <SettingsIcon />
                      设置
                    </span>
                    <span className="popnav-body">账号、扩展配对、服务状态</span>
                  </button>
                  <button type="button" className="popnav-item" onClick={onLogout}>
                    <span className="popnav-title">
                      <LogoutIcon />
                      退出登录
                    </span>
                    <span className="popnav-body">清除本机会话</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </header>

        <main className="console-main">
          <div className="console-inner">{children}</div>
        </main>
      </div>

      <nav className="tabbar" aria-label="主导航">
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`tabbar-link${isActive(route, item.name) ? " is-active" : ""}`}
              onMouseEnter={() => preloadRoute(item.name as PageModuleName)}
              onFocus={() => preloadRoute(item.name as PageModuleName)}
            >
              <Icon />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
