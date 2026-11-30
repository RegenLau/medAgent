import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const target = (process.env.BUILD_TARGET || "all").toLowerCase();

const TARGET_MAP = {
  shortage: {
    input: path.resolve(__dirname, "shortage.html"),
    outDir: path.resolve(__dirname, "../backend/static_shortage"),
  },
  agent: {
    input: path.resolve(__dirname, "agent.html"),
    outDir: path.resolve(__dirname, "../backend/static_agent"),
  },
  all: {
    input: path.resolve(__dirname, "index.html"),
    outDir: path.resolve(__dirname, "../backend/static"),
  },
};

const activeTarget = TARGET_MAP[target] || TARGET_MAP.all;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@ant-design/cssinjs": path.resolve(__dirname, "node_modules/@ant-design/cssinjs"),
    },
  },
  build: {
    outDir: activeTarget.outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: activeTarget.input,
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8916",
    },
  },
});
