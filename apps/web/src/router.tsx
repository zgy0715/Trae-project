import {
  startTransition,
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";

export type Route =
  | { name: "landing" }
  | { name: "login" }
  | { name: "library" }
  | { name: "video"; id: string }
  | { name: "knowledge" }
  | { name: "knowledge_detail"; id: string }
  | { name: "cards" }
  | { name: "search" }
  | { name: "jobs" }
  | { name: "settings" };

export const CONSOLE_HOME = "/videos";

/** 路由实例键：详情页换 id 时也要重新播放页面进场动画。 */
export function routeKey(route: Route): string {
  if (route.name === "video") {
    return `video:${route.id}`;
  }
  if (route.name === "knowledge_detail") {
    return `knowledge:${route.id}`;
  }
  return route.name;
}

function parsePath(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") {
    return { name: "landing" };
  }
  if (path === "/login") {
    return { name: "login" };
  }
  if (path === "/settings") {
    return { name: "settings" };
  }
  if (path === "/cards") {
    return { name: "cards" };
  }
  if (path === "/search") {
    return { name: "search" };
  }
  if (path === "/jobs") {
    return { name: "jobs" };
  }
  if (path === "/knowledge") {
    return { name: "knowledge" };
  }
  const knowledgeMatch = /^\/knowledge\/([^/]+)$/.exec(path);
  if (knowledgeMatch?.[1]) {
    return { name: "knowledge_detail", id: decodeURIComponent(knowledgeMatch[1]) };
  }
  const videoMatch = /^\/videos\/([^/]+)$/.exec(path);
  if (videoMatch?.[1]) {
    return { name: "video", id: decodeURIComponent(videoMatch[1]) };
  }
  if (path === "/videos") {
    return { name: "library" };
  }
  return { name: "landing" };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname));

  useEffect(() => {
    const handlePop = () => {
      const next = parsePath(window.location.pathname);
      // 路由切换属于非紧急更新：新页面 chunk 未到时保留旧页面，
      // 不让 Suspense 的 fallback 把整页内容瞬间清空。
      startTransition(() => setRoute(next));
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  return route;
}

/** 单页导航：滚动复位与进场动画由 Shell 统一处理。 */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === to) {
    return;
  }
  if (options.replace) {
    window.history.replaceState({}, "", to);
  } else {
    window.history.pushState({}, "", to);
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
}

interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
  children: ReactNode;
}

export function Link({ to, children, onClick, ...rest }: LinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };

  return (
    <a href={to} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}

/** 落地页锚点：同页平滑滚动，不触发路由。 */
export function AnchorLink({ to, children, ...rest }: LinkProps) {
  return (
    <a
      href={to}
      onClick={(event) => {
        const target = document.querySelector(to);
        if (!target) {
          return;
        }
        event.preventDefault();
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        window.history.replaceState({}, "", to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
