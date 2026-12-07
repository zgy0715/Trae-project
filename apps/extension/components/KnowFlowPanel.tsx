import { useEffect, useRef, useState, type CSSProperties } from "react";

import type {
  AnalysisSubmitGuard,
  ExtensionInfo,
  VideoContext,
} from "@knowflow/contracts";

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
  guard: AnalysisSubmitGuard;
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
    guard: session.canSubmitAnalysis(),
  };
}

function statusLabel(state: PanelState): string {
  if (state.resolution.status === "ready" && state.guard.allowed) {
    return "身份已就绪";
  }
  if (state.resolution.status === "ready") {
    return "身份已就绪 · 标题待确认";
  }
  if (state.resolution.status === "identity_incomplete") {
    return "身份信息不完整";
  }
  return "当前页面不受支持";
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
          <div>
            <div style={styles.brand}>KnowFlow</div>
            <div style={styles.subtitle}>阶段 2 · 字幕、Seek 与账号同步</div>
          </div>
          <button type="button" style={styles.collapseButton} onClick={() => setCollapsed(true)}>
            收起
          </button>
        </header>

        <div
          style={{
            ...styles.statusChip,
            ...(panelState.guard.allowed ? styles.statusChipOk : styles.statusChipBlocked),
          }}
        >
          {statusLabel(panelState)}
        </div>

        {context ? (
          <dl style={styles.list}>
            <Row label="标题" value={context.title || "（标题尚未获得）"} />
            <Row label="BV 号" value={context.platformVideoId} />
            <Row
              label="分 P"
              value={`P${context.partNumber ?? context.partKey}${
                context.cid ? ` · CID ${context.cid}` : " · CID 未获取"
              }`}
            />
            <Row label="video_key" value={context.pageVideoKey} mono />
            <Row
              label="播放器"
              value={
                context.playerState === "ready"
                  ? "已就绪"
                  : context.playerState === "loading"
                    ? "加载中"
                    : "未找到"
              }
            />
          </dl>
        ) : (
          <p style={styles.message}>{resolutionMessage(panelState.resolution)}</p>
        )}

        <div
          style={{
            ...styles.guardBox,
            ...(panelState.guard.allowed ? styles.guardBoxOk : styles.guardBoxBlocked),
          }}
        >
          <strong style={styles.guardTitle}>分析提交</strong>
          <span>
            {panelState.guard.allowed
              ? "身份已确认；本阶段只做本地验证与字幕保存，不提交 AI 分析。"
              : panelState.guard.message}
          </span>
        </div>

        <LocalValidationSection
          key={`${panelState.generation}:${panelState.context?.pageVideoKey ?? "none"}`}
          session={sessionRef.current}
        />

        <footer style={styles.footer}>
          <span>扩展 v{version}</span>
          <span>Background：{backgroundStatus}</span>
          <span>generation {panelState.generation}</span>
        </footer>

        <p style={styles.note}>
          BV、分 P 与 SPA 身份已通过真实 B 站样本验证；CID 获取尚未实现。字幕与 seek
          用于本地验证；字幕只在你明确点击后上传，不自动提交 AI 分析。
        </p>
      </section>
    </>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={styles.row}>
      <dt style={styles.rowLabel}>{label}</dt>
      <dd style={{ ...styles.rowValue, ...(mono ? styles.mono : {}) }}>{value}</dd>
    </div>
  );
}

function PanelStyles() {
  return (
    <style>{`
      :host { all: initial; }
      * { box-sizing: border-box; }
      button { font-family: inherit; }
    `}</style>
  );
}

const styles: Record<string, CSSProperties> = {
  panel: {
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif',
    fontSize: "13px",
    lineHeight: 1.5,
    color: "#1f2933",
    background: "#ffffff",
    border: "1px solid #d9e2e8",
    borderRadius: "12px",
    boxShadow: "0 8px 24px rgba(15, 42, 56, 0.12)",
    padding: "14px",
    width: "360px",
  },
  header: { display: "flex", justifyContent: "space-between", alignItems: "flex-start" },
  brand: { fontSize: "16px", fontWeight: 700, color: "#0f6f7a", letterSpacing: "0.2px" },
  subtitle: { fontSize: "12px", color: "#61707b" },
  collapseButton: {
    border: "1px solid #c8d4dc",
    background: "#f6f8fa",
    borderRadius: "6px",
    padding: "2px 8px",
    fontSize: "12px",
    cursor: "pointer",
    color: "#43535e",
  },
  statusChip: {
    display: "inline-block",
    marginTop: "10px",
    padding: "3px 10px",
    borderRadius: "999px",
    fontSize: "12px",
    fontWeight: 600,
  },
  statusChipOk: { background: "#e3f5f1", color: "#0b6b5f" },
  statusChipBlocked: { background: "#fdeceb", color: "#a12b23" },
  list: { margin: "10px 0 0", display: "grid", gap: "6px" },
  row: { display: "grid", gridTemplateColumns: "64px 1fr", gap: "8px" },
  rowLabel: { margin: 0, color: "#61707b", fontSize: "12px" },
  rowValue: { margin: 0, wordBreak: "break-all", color: "#1f2933" },
  mono: { fontFamily: "Consolas, 'Courier New', monospace", fontSize: "12px" },
  message: { margin: "10px 0 0", color: "#a12b23" },
  guardBox: {
    marginTop: "12px",
    padding: "8px 10px",
    borderRadius: "8px",
    display: "grid",
    gap: "2px",
    fontSize: "12px",
  },
  guardBoxOk: { background: "#eef7f5", color: "#0b6b5f" },
  guardBoxBlocked: { background: "#fdf3f2", color: "#a12b23" },
  guardTitle: { fontSize: "12px" },
  footer: {
    marginTop: "10px",
    display: "flex",
    flexWrap: "wrap",
    gap: "10px",
    color: "#7a8791",
    fontSize: "11px",
  },
  note: {
    margin: "8px 0 0",
    paddingTop: "8px",
    borderTop: "1px dashed #d9e2e8",
    color: "#7a8791",
    fontSize: "11px",
  },
  collapsedButton: {
    fontFamily: "inherit",
    background: "#0f6f7a",
    color: "#ffffff",
    border: "none",
    borderRadius: "999px",
    padding: "8px 14px",
    fontSize: "12px",
    fontWeight: 600,
    cursor: "pointer",
    boxShadow: "0 4px 12px rgba(15, 42, 56, 0.24)",
  },
};
