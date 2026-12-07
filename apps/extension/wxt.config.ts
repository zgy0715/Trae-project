import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "KnowFlow",
    description: "KnowFlow — 把 B 站课程视频变成能跳回证据的学习知识库（阶段 1）",
    version: "0.1.0",
    // 权限最小化：本阶段只读取 B 站视频页 DOM，不申请 storage/scripting/tabs。
    host_permissions: ["https://www.bilibili.com/video/*"],
  },
});
