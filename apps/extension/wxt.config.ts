import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "KnowFlow",
    description: "KnowFlow — B 站视频学习插件（阶段 2：本地字幕与 seek 验证）",
    version: "0.1.0",
    // 权限最小化：本阶段只读取 B 站视频页 DOM，不申请 storage/scripting/tabs。
    host_permissions: ["https://www.bilibili.com/video/*"],
  },
});
