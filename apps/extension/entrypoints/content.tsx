import { createRoot } from "react-dom/client";

import { KnowFlowPanel } from "../components/KnowFlowPanel";

/**
 * B 站视频页 Content Script。
 *
 * 使用 Shadow DOM 隔离宿主样式；React 面板自行轮询 URL/标题变化以处理 SPA 切换。
 * 本阶段不访问网络、不提交分析、不读取字幕。
 */
export default defineContentScript({
  matches: [
    "https://www.bilibili.com/video/*",
    "https://www.bilibili.com/zh-Hans/video/*",
  ],
  runAt: "document_idle",
  main(ctx) {
    const host = document.createElement("div");
    host.id = "knowflow-extension-root";
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.top = "88px";
    host.style.right = "16px";
    host.style.zIndex = "2147483000";
    host.style.maxHeight = "calc(100vh - 112px)";
    host.style.overflow = "visible";
    host.style.fontFamily = "inherit";

    const shadowRoot = host.attachShadow({ mode: "open" });
    const container = document.createElement("div");
    shadowRoot.appendChild(container);
    document.body.appendChild(host);

    const root = createRoot(container);
    root.render(<KnowFlowPanel />);

    ctx.onInvalidated(() => {
      root.unmount();
      host.remove();
    });
  },
});
