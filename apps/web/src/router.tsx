import {
  startTransition,
  useEffect,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { routeModules, type PageModuleName } from "./route-modules";

export type Route =
  | { name: "landing" }
  | { name: "login" }
  | { name: "library" }
  | { name: "video"; id: string }
  | { name: "transcript"; id: string }
  | { name: "knowledge" }
  | { name: "knowledge_detail"; id: string }
  | { name: "cards" }
  | { name: "conversations" }
  | { name: "conversation"; id: string }
  | { name: "jobs" }
  | { name: "settings" };

export const CONSOLE_HOME = "/";

/** 路由实例键：详情页换 id 时也要重新播放页面进场动画。 */
export function routeKey(route: Route): string {
  if (route.name === "video") {
    return `video:${route.id}`;
  }
  if (route.name === "knowledge_detail") {
    return `knowledge:${route.id}`;
  }
  if (route.name === "conversation") {
    return `conversation:${route.id}`;
  }
  if (route.name === "transcript") {
    return `transcript:${route.id}`;
  }
  return route.name;
}

function parsePath(pathname: string): Route {
  // navigate() 传进来的是完整 href；不剥掉 query/hash 会把带参链接误判成首页。
  const path =
    pathname.split("?")[0]?.split("#")[0]?.replace(/\/+$/, "") || "/";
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
  if (path === "/conversations") {
    return { name: "conversations" };
  }
  const conversationMatch = /^\/conversations\/([^/]+)$/.exec(path);
  if (conversationMatch?.[1]) {
    return { name: "conversation", id: decodeURIComponent(conversationMatch[1]) };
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
  const transcriptMatch = /^\/videos\/([^/]+)\/transcript$/.exec(path);
  if (transcriptMatch?.[1]) {
    return { name: "transcript", id: decodeURIComponent(transcriptMatch[1]) };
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

function pageNameFor(route: Route): PageModuleName | null {
  switch (route.name) {
    case "landing":
    case "login":
      return null;
    case "library":
      return "library";
    case "video":
      return "video";
    case "transcript":
      return "transcript";
    case "knowledge":
      return "knowledge";
    case "knowledge_detail":
      return "knowledge_detail";
    case "cards":
      return "cards";
    case "conversations":
      return "conversations";
    case "conversation":
      return "conversation";
    case "jobs":
      return "jobs";
    case "settings":
      return "settings";
  }
}

let currentRoute: Route = parsePath(window.location.pathname);
const listeners = new Set<() => void>();
let pendingNavigation = 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function commitRoute(next: Route): void {
  currentRoute = next;
  for (const listener of listeners) {
    listener();
  }
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => { finished: Promise<void> };
};

function commitWithMotion(next: Route): void {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as ViewTransitionDocument;
  if (!doc.startViewTransition || reduce) {
    startTransition(() => commitRoute(next));
    return;
  }
  document.documentElement.classList.add("vt-running");
  try {
    const transition = doc.startViewTransition(() => {
      // 同步提交 React，否则快照会拍到上一页。
      flushSync(() => commitRoute(next));
    });
    void transition.finished.finally(() => {
      document.documentElement.classList.remove("vt-running");
    });
  } catch {
    document.documentElement.classList.remove("vt-running");
    startTransition(() => commitRoute(next));
  }
}

async function applyRoute(next: Route): Promise<void> {
  const token = ++pendingNavigation;
  const pageName = pageNameFor(next);
  // 先等懒加载 chunk 就绪，再启动 View Transition，避免快照拍到骨架。
  if (pageName) {
    await routeModules[pageName]().catch(() => undefined);
  }
  if (token !== pendingNavigation) {
    return;
  }
  commitWithMotion(next);
}

export function useRoute(): Route {
  useEffect(() => {
    const handlePop = () => {
      void applyRoute(parsePath(window.location.pathname));
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  return useSyncExternalStore(subscribe, () => currentRoute, () => currentRoute);
}

/** 单页导航：先预取 chunk，再走 View Transition；替换历史记录时不重复。 */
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
  void applyRoute(parsePath(to));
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


