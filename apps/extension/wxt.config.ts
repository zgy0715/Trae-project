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
    ],
  },
});
