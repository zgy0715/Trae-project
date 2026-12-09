import { Suspense, lazy, useCallback, useEffect, useState } from "react";

import { fetchMe, logout, type WebUser } from "./api";
import { Backdrop } from "./components/Backdrop";
import { ConsoleShell } from "./components/ConsoleShell";
import { routeModules } from "./route-modules";
import { CONSOLE_HOME, navigate, routeKey, useRoute } from "./router";

const LandingPage = lazy(() =>
  routeModules.landing().then((m) => ({ default: m.LandingPage })),
);
const LoginPage = lazy(() =>
  routeModules.login().then((m) => ({ default: m.LoginPage })),
);
const LibraryPage = lazy(() =>
  routeModules.library().then((m) => ({ default: m.LibraryPage })),
);
const VideoPage = lazy(() =>
  routeModules.video().then((m) => ({ default: m.VideoPage })),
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
const SearchPage = lazy(() =>
  routeModules.search().then((m) => ({ default: m.SearchPage })),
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
        </div>
      </Suspense>
    </ConsoleShell>
  );
}
