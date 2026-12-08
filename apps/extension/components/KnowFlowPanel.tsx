import { useEffect, useRef, useState, type CSSProperties } from "react";

import type { ExtensionInfo, VideoContext } from "@knowflow/contracts";

import { pageObservationSignature, readPageObservation } from "../adapters/bilibili-dom";
import { createBilibiliAdapter } from "../adapters/bilibili";
import type { IdentityResolution } from "../adapters/types";
import { VideoContextSession } from "../lib/video-context-session";
import { LocalValidationSection } from "./LocalValidationSection";

const adapter = createBilibiliAdapter();

interface PanelState {
  generation: number;
  context: VideoContext | null;
  resolution: IdentityResolution;
}

interface ExtensionInfoResponse {
  data?: ExtensionInfo;
  requestId?: string;
}

function buildState(session: VideoContextSession): PanelState {
  return {
    generation: session.generation,
    context: session.currentContext,
    resolution: session.currentResolution,
  };
}

function playerLabel(context: VideoContext): string {
  if (context.playerState === "ready") {
    return "播放器已就绪";
  }
  return context.playerState === "loading" ? "播放器加载中" : "未找到播放器";
}

function resolutionMessage(resolution: IdentityResolution): string {
  return resolution.status === "ready" ? "" : resolution.message;
}

export function KnowFlowPanel() {
  const sessionRef = useRef<VideoContextSession | null>(null);
  if (sessionRef.current === null) {
    sessionRef.current = new VideoContextSession(adapter);
  }

  const [panelState, setPanelState] = useState<PanelState>(() =>
    buildState(sessionRef.current as VideoContextSession),
  );
  const [collapsed, setCollapsed] = useState(false);
  const [extensionInfo, setExtensionInfo] = useState<ExtensionInfo | "unavailable" | null>(null);

  useEffect(() => {
    const session = sessionRef.current;
    if (!session) {
      return;
    }

    let lastSignature = "";
    let disposed = false;

    const tick = () => {
      if (disposed) {
        return;
      }
      const observation = readPageObservation();
      const signature = pageObservationSignature(observation);
      if (signature === lastSignature) {
        return;
      }
      lastSignature = signature;
      const transition = session.applyObservation(observation);
      if (transition.changed) {
        setPanelState(buildState(session));
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 600);
    window.addEventListener("popstate", tick);
    window.addEventListener("hashchange", tick);

    const titleElement = document.querySelector("title");
    const titleObserver = titleElement ? new MutationObserver(tick) : null;
    titleObserver?.observe(titleElement as Node, { childList: true });

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.removeEventListener("popstate", tick);
      window.removeEventListener("hashchange", tick);
      titleObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    browser.runtime
      .sendMessage({ type: "GET_EXTENSION_INFO", requestId: crypto.randomUUID() })
      .then((response: ExtensionInfoResponse) => {
        if (!cancelled) {
          setExtensionInfo(response?.data ?? "unavailable");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExtensionInfo("unavailable");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const context = panelState.context;
  const version =
    extensionInfo && extensionInfo !== "unavailable" ? extensionInfo.version : "—";
  const backgroundStatus =
    extensionInfo === null ? "检测中" : extensionInfo === "unavailable" ? "未连接" : "运行中";

  if (collapsed) {
    return (
      <>
        <PanelStyles />
        <button type="button" style={styles.collapsedButton} onClick={() => setCollapsed(false)}>
          KnowFlow
        </button>
      </>
    );
  }

  return (
    <>
      <PanelStyles />
      <section style={styles.panel} aria-label="KnowFlow 学习面板">
        <header style={styles.header}>
          <div style={styles.brandRow}>
            <span style={styles.mark} aria-hidden="true" />
            <span style={styles.brand}>KnowFlow</span>
          </div>
          <button type="button" style={styles.collapseButton} onClick={() => setCollapsed(true)}>
            收起
          </button>
        </header>

        {context ? (
          <div style={styles.video}>
            <h1 style={styles.videoTitle}>{context.title || "标题尚未获得"}</h1>
            <p style={styles.videoMeta}>
              <span>P{context.partNumber ?? context.partKey}</span>
              <span style={styles.sep}>·</span>
              <span>{playerLabel(context)}</span>
            </p>
          </div>
        ) : (
          <p style={styles.blocked}>
            {resolutionMessage(panelState.resolution) || "当前页面不是受支持的 B 站视频页。"}
          </p>
        )}

        <LocalValidationSection
          key={`${panelState.generation}:${panelState.context?.pageVideoKey ?? "none"}`}
          session={sessionRef.current}
          context={context}
          version={version}
          backgroundStatus={backgroundStatus}
          generation={panelState.generation}
        />
      </section>
    </>
  );
}

function PanelStyles() {
  return (
    <style>{`
      :host { all: initial; }
      * { box-sizing: border-box; }
      button, input, summary { font-family: inherit; }
      button { transition: opacity .16s ease, background-color .16s ease; }
      button:not(:disabled):hover { opacity: .84; }
      button:disabled { opacity: .42; cursor: default; }
      input:focus { outline: 2px solid rgba(15, 107, 88, .32); outline-offset: 1px; }
      summary:hover { opacity: .78; }
      details > summary { list-style: none; }
      details > summary::-webkit-details-marker { display: none; }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
    `}</style>
  );
}

const INK = "#17161a";
const INK_2 = "#46434d";
const MUTED = "#7a7682";
const LINE = "rgba(23, 22, 26, 0.09)";
const ACCENT = "#0f6b58";
const ACCENT_SOFT = "rgba(15, 107, 88, 0.09)";
const BG = "#faf9f6";
const CARD = "#ffffff";
const ERROR = "#ac3327";
const ERROR_SOFT = "rgba(172, 51, 39, 0.07)";
const WARN = "#a1600a";

const styles: Record<string, CSSProperties> = {
  panel: {
    fontFamily:
      '"Segoe UI Variable Text", "SF Pro Text", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
    fontSize: "15px",
    lineHeight: 1.6,
    color: INK,
    background: BG,
    border: `1px solid ${LINE}`,
    borderRadius: "20px",
    boxShadow: "0 2px 6px rgba(23,22,26,.05), 0 28px 56px -28px rgba(23,22,26,.25)",
    padding: "18px",
    width: "392px",
    maxHeight: "calc(100vh - 112px)",
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "8px",
  },
  brandRow: { display: "inline-flex", alignItems: "center", gap: "7px" },
  mark: {
    width: "8px",
    height: "8px",
    borderRadius: "3px",
    background: ACCENT,
    boxShadow: `0 0 0 4px ${ACCENT_SOFT}`,
  },
  brand: {
    fontFamily:
      '"Segoe UI Variable Display", "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: "16px",
    fontWeight: 600,
    letterSpacing: "-0.03em",
    color: INK,
  },
  collapseButton: {
    border: "none",
    background: "none",
    padding: "4px 6px",
    borderRadius: "999px",
    color: MUTED,
    fontSize: "14px",
    cursor: "pointer",
  },
  video: { marginTop: "16px" },
  videoTitle: {
    margin: 0,
    fontFamily:
      '"Segoe UI Variable Display", "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: "19px",
    fontWeight: 600,
    lineHeight: 1.4,
    letterSpacing: "-0.02em",
    color: INK,
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    overflowWrap: "break-word",
  },
  videoMeta: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    margin: "8px 0 0",
    color: MUTED,
    fontSize: "14px",
  },
  sep: { color: LINE },
  blocked: {
    margin: "16px 0 0",
    padding: "12px 14px",
    borderRadius: "12px",
    background: ERROR_SOFT,
    color: ERROR,
    fontSize: "14px",
    lineHeight: 1.6,
  },
  collapsedButton: {
    fontFamily: "inherit",
    background: ACCENT,
    color: "#fdfcfa",
    border: "none",
    borderRadius: "999px",
    padding: "9px 16px",
    fontSize: "14px",
    fontWeight: 500,
    cursor: "pointer",
    boxShadow: "0 8px 22px -10px rgba(15,107,88,.6)",
  },
};
