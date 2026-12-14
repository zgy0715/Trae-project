import { Suspense, lazy, useCallback, useEffect, useState } from "react";

import { ApiRequestError, fetchMe, logout, type WebUser } from "./api";
import { AppShell } from "./components/AppShell";
import { Backdrop } from "./components/Backdrop";
import { FlowMark } from "./components/Brand";
import { errorMessage } from "./lib/format";
import { clearCatalogCaches } from "./lib/use-catalog-page";
import { LandingPage } from "./pages/LandingPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { routeModules } from "./route-modules";
import { CONSOLE_HOME, navigate, routeKey, useRoute } from "./router";

const LibraryPage = lazy(() =>
  routeModules.library().then((m) => ({ default: m.LibraryPage })),
);
const HomePage = lazy(() =>
  routeModules.home().then((m) => ({ default: m.HomePage })),
);
const VideoPage = lazy(() =>
  routeModules.video().then((m) => ({ default: m.VideoPage })),
);
const TranscriptPage = lazy(() =>
  routeModules.transcript().then((m) => ({ default: m.TranscriptPage })),
);
const KnowledgePage = lazy(() =>
  routeModules.knowledge().then((m) => ({ default: m.KnowledgePage })),
);
const KnowledgeDetailPage = lazy(() =>
  routeModules.knowledge_detail().then((m) => ({
    default: m.KnowledgeDetailPage,
  })),
);
const CardsPage = lazy(() =>
  routeModules.cards().then((m) => ({ default: m.CardsPage })),
);
const ConversationsPage = lazy(() =>
  routeModules.conversations().then((m) => ({ default: m.ConversationsPage })),
);
const ConversationPage = lazy(() =>
  routeModules.conversation().then((m) => ({ default: m.ConversationPage })),
);
const JobsPage = lazy(() =>
  routeModules.jobs().then((m) => ({ default: m.JobsPage })),
);
const SettingsPage = lazy(() =>
  routeModules.settings().then((m) => ({ default: m.SettingsPage })),
);

type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: WebUser };

function Boot({ label = "正在载入" }: { label?: string }) {
  return (
    <div className="boot" aria-busy="true" aria-live="polite">
      <FlowMark size={32} decorative />
      <span className="boot-label">{label}</span>
    </div>
  );
}

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    navigate(to, { replace: true });
  }, [to]);
  return <Boot />;
}

export function App() {
  const route = useRoute();
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [authError, setAuthError] = useState<string | null>(null);
  const [authAttempt, setAuthAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setAuthError(null);
    fetchMe()
      .then((data) => {
        if (active) {
          setAuth(
            data?.user
              ? { status: "authenticated", user: data.user }
              : { status: "anonymous" },
          );
        }
      })
      .catch((caught: unknown) => {
        if (!active) return;
        if (caught instanceof ApiRequestError && caught.status === 401) {
          setAuth({ status: "anonymous" });
          return;
        }
        // 断网/超时不能把人踢回登录页，保留外壳并给可重试提示。
        setAuth({ status: "loading" });
        setAuthError(errorMessage(caught));
      });
    return () => {
      active = false;
    };
  }, [authAttempt]);

  useEffect(() => {
    const handleUnauthorized = () => {
      clearCatalogCaches();
      setAuth({ status: "anonymous" });
    };
    window.addEventListener("knowflow:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("knowflow:unauthorized", handleUnauthorized);
  }, []);

  const handleAuthenticated = useCallback((user: WebUser) => {
    setAuth({ status: "authenticated", user });
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch {
      // 网络失败也回到落地页；服务端会话会在过期后失效。
    }
    clearCatalogCaches();
    setAuth({ status: "anonymous" });
    navigate("/");
  }, []);

  if (authError) {
    return (
      <>
        <Backdrop />
        <div className="page-stack">
          <div className="boot" role="alert">
            <FlowMark size={32} decorative />
            <p className="boot-label">无法连接服务器</p>
            <p className="inline-note">{authError}</p>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAuthAttempt((value) => value + 1)}
            >
              重试
            </button>
          </div>
        </div>
      </>
    );
  }

  const authed = auth.status === "authenticated";
  // `?landing=1` 让登录用户也能打开落地页；登录后 `/` 默认仍是工作台首页。
  const forceLanding = new URLSearchParams(window.location.search).get("landing") === "1";

  // `/` 按登录态分支：未登录是落地页，登录后是工作台首页（同一个路由）。
  if (route.name === "landing" && (!authed || forceLanding)) {
    if (auth.status === "loading") {
      return <Boot />;
    }
    return (
      <>
        <Backdrop />
        <div className="page-stack">
          <LandingPage authed={authed} />
        </div>
      </>
    );
  }

  if (auth.status === "loading") {
    return <Boot />;
  }

  if (!authed) {
    if (route.name === "register") {
      return (
        <>
          <Backdrop />
          <div className="page-stack">
            <RegisterPage next={CONSOLE_HOME} onAuthenticated={handleAuthenticated} />
          </div>
        </>
      );
    }
    const next =
      route.name === "login"
        ? CONSOLE_HOME
        : `${window.location.pathname}${window.location.search}`;
    return (
      <>
        <Backdrop />
        <div className="page-stack">
          <LoginPage next={next} onAuthenticated={handleAuthenticated} />
        </div>
      </>
    );
  }

  if (route.name === "login" || route.name === "register") {
    return <Redirect to={CONSOLE_HOME} />;
  }

  return (
    <AppShell key={auth.user.id} user={auth.user} route={route} onLogout={() => void handleLogout()}>
      <Suspense
        fallback={
          <div className="page-fallback" aria-busy="true">
            <span className="sk-line is-lg" />
            <span className="sk-line" />
            <span className="sk-line is-short" />
          </div>
        }
      >
        <div className="page-transition" key={routeKey(route)}>
          {route.name === "landing" && <HomePage userId={auth.user.id} />}
          {route.name === "library" && <LibraryPage />}
          {route.name === "video" && (
            <VideoPage key={route.id} videoId={route.id} userId={auth.user.id} />
          )}
          {route.name === "transcript" && (
            <TranscriptPage
              key={`${route.id}:${window.location.search}`}
              videoId={route.id}
            />
          )}
          {route.name === "knowledge" && <KnowledgePage />}
          {route.name === "knowledge_detail" && (
            <KnowledgeDetailPage key={route.id} kbId={route.id} />
          )}
          {route.name === "cards" && <CardsPage />}
          {route.name === "conversations" && <ConversationsPage />}
          {route.name === "conversation" && (
            <ConversationPage key={route.id} threadId={route.id} />
          )}
          {route.name === "jobs" && <JobsPage />}
          {route.name === "settings" && (
            <SettingsPage user={auth.user} onLogout={() => void handleLogout()} />
          )}
        </div>
      </Suspense>
    </AppShell>
  );
}
