import { useEffect, useRef, type ReactNode } from "react";

import type { WebUser } from "../api";
import { Link, type Route } from "../router";
import { LibraryIcon, LogoutIcon, SettingsIcon, VideoIcon } from "./icons";

const NAV = [
  { to: "/videos", name: "library", label: "视频库", icon: VideoIcon },
  { to: "/knowledge", name: "knowledge", label: "知识库", icon: LibraryIcon },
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

function routeKey(route: Route): string {
  if (route.name === "video") {
    return `video:${route.id}`;
  }
  if (route.name === "knowledge_detail") {
    return `knowledge:${route.id}`;
  }
  return route.name;
}

interface ConsoleShellProps {
  user: WebUser;
  route: Route;
  onLogout: () => void;
  children: ReactNode;
}

export function ConsoleShell({ user, route, onLogout, children }: ConsoleShellProps) {
  const mainRef = useRef<HTMLElement | null>(null);
  const key = routeKey(route);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
    const element = mainRef.current;
    if (!element) {
      return;
    }
    element.classList.remove("is-entering");
    void element.offsetWidth;
    element.classList.add("is-entering");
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

        <nav className="rail-nav" aria-label="主导航">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`rail-link${isActive(route, item.name) ? " is-active" : ""}`}
              >
                <Icon />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="rail-foot">
          <div className="rail-user">
            <span className="avatar" aria-hidden="true">
              {user.username.slice(0, 1).toUpperCase()}
            </span>
            <span className="rail-user-name">{user.username}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={onLogout}
              aria-label="退出登录"
              title="退出登录"
            >
              <LogoutIcon />
            </button>
          </div>
        </div>
      </aside>

      <main className="console-main" ref={mainRef}>
        <div className="console-inner">{children}</div>
      </main>

      <nav className="tabbar" aria-label="主导航">
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`tabbar-link${isActive(route, item.name) ? " is-active" : ""}`}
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
