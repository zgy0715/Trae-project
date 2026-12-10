import type { WebUser } from "../api";
import { preloadRoute, type PageModuleName } from "../route-modules";
import { Link, type Route } from "../router";
import { AccountMenu } from "./AccountMenu";
import { FlowMark } from "./Brand";
import {
  CardIcon,
  ChatIcon,
  HomeIcon,
  LibraryIcon,
  SearchIcon,
  SettingsIcon,
  TimelineIcon,
  VideoIcon,
} from "./icons";

const NAV = [
  { to: "/", name: "home", label: "首页", icon: HomeIcon },
  { to: "/videos", name: "library", label: "视频库", icon: VideoIcon },
  { to: "/knowledge", name: "knowledge", label: "知识库", icon: LibraryIcon },
  { to: "/cards", name: "cards", label: "卡片库", icon: CardIcon },
  { to: "/search", name: "search", label: "搜索", icon: SearchIcon },
  { to: "/conversations", name: "conversations", label: "对话", icon: ChatIcon },
  { to: "/jobs", name: "jobs", label: "任务", icon: TimelineIcon },
  { to: "/settings", name: "settings", label: "设置", icon: SettingsIcon },
] as const;

function isActive(route: Route, name: string): boolean {
  if (name === "home") {
    return route.name === "landing";
  }
  if (name === "library") {
    return (
      route.name === "library" ||
      route.name === "video" ||
      route.name === "transcript"
    );
  }
  if (name === "knowledge") {
    return route.name === "knowledge" || route.name === "knowledge_detail";
  }
  if (name === "conversations") {
    return route.name === "conversations" || route.name === "conversation";
  }
  return route.name === name;
}

interface RailProps {
  route: Route;
  user: WebUser;
  onLogout: () => void;
  expanded: boolean;
}

/** 左侧导航：默认 64px 图标，展开后带文字；窄屏时同一份导航渲染成底部 tab。 */
export function Rail({ route, user, onLogout, expanded }: RailProps) {
  return (
    <>
      <aside className="app-rail">
        <Link to="/" className="rail-brand" aria-label="KnowFlow 首页" title="KnowFlow">
          <FlowMark size={24} decorative />
          {expanded && <span className="brand-name">KnowFlow</span>}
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
                title={expanded ? undefined : item.label}
                onMouseEnter={preload}
                onFocus={preload}
              >
                <Icon />
                {expanded && <span className="rail-label">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="rail-account">
          {expanded && <span className="rail-account-name">{user.username}</span>}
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
