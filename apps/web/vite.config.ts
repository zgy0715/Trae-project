import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      // 开发期通过 Vite 代理访问本机 FastAPI，避免 Web 与 API 的 Origin 分裂。
      // 允许用 KF_API_TARGET 指向临时/隔离的验证实例，不影响默认 8000。
      "/api": {
        target: process.env.KF_API_TARGET ?? "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
