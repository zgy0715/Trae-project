import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type PanelSide = "context" | "evidence";

export interface PanelApi {
  contextTarget: HTMLElement | null;
  evidenceTarget: HTMLElement | null;
  hasContext: boolean;
  hasEvidence: boolean;
  contextOpen: boolean;
  evidenceOpen: boolean;
  register: (side: PanelSide, provided: boolean) => void;
  setContextOpen: (open: boolean) => void;
  openEvidence: () => void;
  closeEvidence: () => void;
}

const PanelContext = createContext<PanelApi | null>(null);

export function PanelProvider({ value, children }: { value: PanelApi; children: ReactNode }) {
  return <PanelContext.Provider value={value}>{children}</PanelContext.Provider>;
}

export function usePanels(): PanelApi {
  const api = useContext(PanelContext);
  if (!api) {
    throw new Error("usePanels 只能在 AppShell 内使用");
  }
  return api;
}

/**
 * 把页面内容渲染到外壳的上下文栏或证据栏里。
 * 用 portal 而不是把节点塞进外壳状态：页面自己的数据与生命周期保持不变，
 * 外壳只负责栏宽、折叠与响应式。
 */
export function PanelSlot({ side, children }: { side: PanelSide; children: ReactNode }) {
  const { contextTarget, evidenceTarget, register } = usePanels();
  const target = side === "context" ? contextTarget : evidenceTarget;

  useEffect(() => {
    register(side, true);
    return () => register(side, false);
  }, [side, register]);

  if (!target) {
    return null;
  }
  return createPortal(children, target);
}
