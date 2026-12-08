import { useEffect, useState, type MouseEvent } from "react";

import type { WebUser } from "../api";
import { Link, type Route } from "../router";

interface HeaderProps {
  user: WebUser;
  route: Route;
  query: string;
  onQueryChange: (value: string) => void;
  onLogout: () => void;
}

function closeMenu(event: MouseEvent<HTMLDivElement>) {
  const details = event.currentTarget.closest("details");
  details?.removeAttribute("open");
}

export function Header({ user, route, query, onQueryChange, onLogout }: HeaderProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 8);
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <header className={`topbar${scrolled ? " is-scrolled" : ""}`}>
      <div className="topbar-inner">
        <Link to="/" className="wordmark" aria-label="KnowFlow 视频库">
          KnowFlow
        </Link>

        <nav className="topbar-nav" aria-label="主导航">
          <Link
            to="/"
            className={`nav-link${route.name === "library" ? " is-active" : ""}`}
          >
            视频库
          </Link>
          <Link
            to="/knowledge"
            className={`nav-link${
              route.name === "knowledge" || route.name === "knowledge_detail"
                ? " is-active"
                : ""
            }`}
          >
            知识库
          </Link>
          <Link
            to="/settings"
            className={`nav-link${route.name === "settings" ? " is-active" : ""}`}
          >
            设置
          </Link>
        </nav>

        <div className="topbar-right">
          {route.name === "library" && (
            <label className="search-field">
              <span className="sr-only">搜索视频</span>
              <input
                type="search"
                value={query}
                onChange={(event) => onQueryChange(event.currentTarget.value)}
                placeholder="搜索视频"
                autoComplete="off"
              />
            </label>
          )}

          <details className="user-menu">
            <summary>{user.username}</summary>
            <div className="user-menu-panel" onClick={closeMenu}>
              <Link to="/settings">设置</Link>
              <button type="button" onClick={onLogout}>
                退出登录
              </button>
            </div>
          </details>

          <details className="mobile-menu">
            <summary aria-label="打开菜单">☰</summary>
            <div className="user-menu-panel mobile-panel" onClick={closeMenu}>
              <Link to="/">视频库</Link>
              <Link to="/knowledge">知识库</Link>
              <Link to="/settings">设置</Link>
              <button type="button" onClick={onLogout}>
                退出登录
              </button>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
