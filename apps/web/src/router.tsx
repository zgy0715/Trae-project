import {
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";

export type Route =
  | { name: "library" }
  | { name: "video"; id: string }
  | { name: "knowledge" }
  | { name: "knowledge_detail"; id: string }
  | { name: "settings" };

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => unknown;
};

function parsePath(pathname: string): Route {
  if (pathname === "/settings" || pathname === "/settings/") {
    return { name: "settings" };
  }
  if (pathname === "/knowledge" || pathname === "/knowledge/") {
    return { name: "knowledge" };
  }
  const knowledgeMatch = /^\/knowledge\/([^/]+)\/?$/.exec(pathname);
  if (knowledgeMatch?.[1]) {
    return { name: "knowledge_detail", id: decodeURIComponent(knowledgeMatch[1]) };
  }
  const match = /^\/videos\/([^/]+)\/?$/.exec(pathname);
  if (match?.[1]) {
    return { name: "video", id: decodeURIComponent(match[1]) };
  }
  return { name: "library" };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname));

  useEffect(() => {
    const handlePop = () => setRoute(parsePath(window.location.pathname));
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  return route;
}

export function navigate(to: string): void {
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === to) {
    return;
  }
  const apply = () => {
    window.history.pushState({}, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  const viewTransition = (document as ViewTransitionDocument).startViewTransition;
  if (typeof viewTransition === "function") {
    viewTransition.call(document, apply);
  } else {
    apply();
  }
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
