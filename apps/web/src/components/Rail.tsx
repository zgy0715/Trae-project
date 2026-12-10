import type { WebUser } from "../api";
import { preloadRoute, type PageModuleName } from "../route-modules";
import { Link, type Route } from "../router";
import { AccountMenu } from "./AccountMenu";
import { FlowMark } from "./Brand";
import {
  CardIcon,
  LibraryIcon,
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

interface RailProps {
  route: Route;
  user: WebUser;
  onLogout: () => void;
}

/** 左侧 64px 图标导航；窄屏时同一份导航渲染成底部 tab。 */
export function Rail({ route, user, onLogout }: RailProps) {
  return (
    <>
      <aside className="app-rail">
        <Link to="/" className="rail-brand" aria-label="KnowFlow 首页" title="KnowFlow">
          <FlowMark size={24} decorative />
        </Link>

        <nav className="rail-nav" aria-label="主导航">
          {NAV.map((item) => {
            const Icon = item.icon;
            const preload = () => preloadRoute(item.name as PageModuleName);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`rail-link${isActive(route, item.name) ? " is-active" : ""}`}
                aria-label={item.label}
                title={item.label}
                onMouseEnter={preload}
                onFocus={preload}
              >
                <Icon />
              </Link>
            );
          })}
        </nav>

        <div className="rail-account">
          <AccountMenu user={user} onLogout={onLogout} />
        </div>
      </aside>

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
    </>
  );
}
