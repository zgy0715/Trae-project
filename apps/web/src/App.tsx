import { useCallback, useEffect, useRef, useState } from "react";

import { ApiRequestError, fetchMe, logout, type WebUser } from "./api";
import { Header } from "./components/Header";
import { SkeletonBlock } from "./components/Skeleton";
import { LibraryPage } from "./pages/LibraryPage";
import { LoginPage } from "./pages/LoginPage";
import { KnowledgeDetailPage } from "./pages/KnowledgeDetailPage";
import { KnowledgePage } from "./pages/KnowledgePage";
import { SettingsPage } from "./pages/SettingsPage";
import { VideoPage } from "./pages/VideoPage";
import { navigate, useRoute } from "./router";

type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: WebUser };

export function App() {
  const route = useRoute();
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchMe()
      .then((data) => {
        if (!active) {
          return;
        }
        setAuth(
          data?.user
            ? { status: "authenticated", user: data.user }
            : { status: "anonymous" },
        );
      })
      .catch((caught: unknown) => {
        if (!active) {
          return;
        }
        setAuth({ status: "anonymous" });
        if (!(caught instanceof ApiRequestError && caught.status === 401)) {
          setAuthError(caught instanceof Error ? caught.message : "无法连接服务端。");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => setAuth({ status: "anonymous" });
    window.addEventListener("knowflow:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("knowflow:unauthorized", handleUnauthorized);
  }, []);

  const routeKey =
    route.name === "video"
      ? `video:${route.id}`
      : route.name === "knowledge_detail"
        ? `knowledge:${route.id}`
        : route.name;
  const pageRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
    const element = pageRef.current;
    if (!element) {
      return;
    }
    element.classList.remove("page-in");
    void element.offsetWidth;
    element.classList.add("page-in");
  }, [routeKey]);

  const handleAuthenticated = useCallback((user: WebUser) => {
    setAuth({ status: "authenticated", user });
    setAuthError(null);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch {
      // 网络失败也回到登录页；服务端会话会在过期后失效。
    }
    setAuth({ status: "anonymous" });
    setQuery("");
    navigate("/");
  }, []);

  if (auth.status === "loading") {
    return (
      <div className="boot-screen" aria-busy="true">
        <span className="boot-wordmark">KnowFlow</span>
        <div className="boot-skeleton">
          <SkeletonBlock className="skeleton-line skeleton-line-title" />
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
        </div>
      </div>
    );
  }

  if (auth.status === "anonymous") {
    return <LoginPage initialError={authError} onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="app-shell">
      <Header
        user={auth.user}
        route={route}
        query={query}
        onQueryChange={setQuery}
        onLogout={() => void handleLogout()}
      />
      <main className="page" ref={pageRef}>
        {route.name === "library" && (
          <LibraryPage query={query} onQueryChange={setQuery} />
        )}
        {route.name === "video" && <VideoPage key={route.id} videoId={route.id} />}
        {route.name === "knowledge" && <KnowledgePage />}
        {route.name === "knowledge_detail" && (
          <KnowledgeDetailPage key={route.id} kbId={route.id} />
        )}
        {route.name === "settings" && (
          <SettingsPage user={auth.user} onLogout={() => void handleLogout()} />
        )}
      </main>
    </div>
  );
}
