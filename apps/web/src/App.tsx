import { Suspense, lazy, useCallback, useEffect, useState } from "react";

import { fetchMe, logout, type WebUser } from "./api";
import { Backdrop } from "./components/Backdrop";
import { ConsoleShell } from "./components/ConsoleShell";
import { CONSOLE_HOME, navigate, useRoute } from "./router";

const LandingPage = lazy(() =>
  import("./pages/LandingPage").then((m) => ({ default: m.LandingPage })),
);
const LoginPage = lazy(() =>
  import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })),
);
const LibraryPage = lazy(() =>
  import("./pages/LibraryPage").then((m) => ({ default: m.LibraryPage })),
);
const VideoPage = lazy(() =>
  import("./pages/VideoPage").then((m) => ({ default: m.VideoPage })),
);
const KnowledgePage = lazy(() =>
  import("./pages/KnowledgePage").then((m) => ({ default: m.KnowledgePage })),
);
const KnowledgeDetailPage = lazy(() =>
  import("./pages/KnowledgeDetailPage").then((m) => ({
    default: m.KnowledgeDetailPage,
  })),
);
const CardsPage = lazy(() =>
  import("./pages/CardsPage").then((m) => ({ default: m.CardsPage })),
);
const SearchPage = lazy(() =>
  import("./pages/SearchPage").then((m) => ({ default: m.SearchPage })),
);
const JobsPage = lazy(() =>
  import("./pages/JobsPage").then((m) => ({ default: m.JobsPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: WebUser };

function Boot({ label = "正在载入" }: { label?: string }) {
  return (
    <div className="boot" aria-busy="true" aria-live="polite">
      <span className="boot-mark">K</span>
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

  useEffect(() => {
    let active = true;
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
      .catch(() => {
        if (active) {
          setAuth({ status: "anonymous" });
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

  const handleAuthenticated = useCallback((user: WebUser) => {
    setAuth({ status: "authenticated", user });
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch {
      // 网络失败也回到落地页；服务端会话会在过期后失效。
    }
    setAuth({ status: "anonymous" });
    navigate("/");
  }, []);

  const authed = auth.status === "authenticated";

  if (route.name === "landing") {
    return (
      <>
        <Backdrop />
        <div className="page-stack">
          <Suspense fallback={<Boot />}>
            <LandingPage authed={authed} />
          </Suspense>
        </div>
      </>
    );
  }

  if (auth.status === "loading") {
    return <Boot />;
  }

  if (!authed) {
    const next =
      route.name === "login"
        ? CONSOLE_HOME
        : `${window.location.pathname}${window.location.search}`;
    return (
      <>
        <Backdrop />
        <div className="page-stack">
          <Suspense fallback={<Boot />}>
            <LoginPage next={next} onAuthenticated={handleAuthenticated} />
          </Suspense>
        </div>
      </>
    );
  }

  if (route.name === "login") {
    return <Redirect to={CONSOLE_HOME} />;
  }

  return (
    <ConsoleShell user={auth.user} route={route} onLogout={() => void handleLogout()}>
      <Suspense fallback={<div className="page-fallback" aria-busy="true" />}>
        {route.name === "library" && <LibraryPage />}
        {route.name === "video" && <VideoPage key={route.id} videoId={route.id} />}
        {route.name === "knowledge" && <KnowledgePage />}
        {route.name === "knowledge_detail" && (
          <KnowledgeDetailPage key={route.id} kbId={route.id} />
        )}
        {route.name === "cards" && <CardsPage />}
        {route.name === "search" && <SearchPage />}
        {route.name === "jobs" && <JobsPage />}
        {route.name === "settings" && (
          <SettingsPage user={auth.user} onLogout={() => void handleLogout()} />
        )}
      </Suspense>
    </ConsoleShell>
  );
}
