import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "KnowFlow",
    description: "KnowFlow — B 站视频学习插件（阶段 2：字幕、seek 与账号事实层）",
    version: "0.1.0",
    // ADR-013：仅新增 storage 保存配对令牌与 API 地址；不新增 tabs/scripting/cookies/all_urls。
    permissions: ["storage"],
    host_permissions: ["https://www.bilibili.com/video/*"],
  },
});
