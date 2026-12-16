import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "KnowFlow",
    description: "整理 B 站视频的总结、章节和要点，点击原话回到视频，把有用的内容存进知识库。",
    version: "0.1.0",
    // ADR-013：仅新增 storage 保存配对令牌与 API 地址；不新增 tabs/scripting/cookies/all_urls。
    permissions: ["storage"],
    host_permissions: [
      "https://www.bilibili.com/video/*",
      "https://www.bilibili.com/zh-Hans/video/*",
      // 决策 46：公网部署的 API 域名。解压加载的扩展 ID 随路径变化，CORS 白名单无法覆盖评审机器，
      // 只放行这一个 API 域名，让后台 Service Worker 能直接调用；不使用 <all_urls>。
      "http://8.148.235.160/*",
    ],
  },
});
