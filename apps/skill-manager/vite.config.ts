import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// dev 模式下 /api 代理到本地 API 服务（scripts/dev.mjs 负责同时拉起两者并传端口）。
const apiPort = Number(process.env.SKILL_MANAGER_API_PORT ?? 47321);
const devToken = process.env.SKILL_MANAGER_TOKEN ?? "dev-token";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "inject-dev-token",
      apply: "serve",
      transformIndexHtml: (html) =>
        html.replace("<head>", `<head><meta name="skill-manager-token" content="${devToken}">`),
    },
  ],
  resolve: {
    alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
