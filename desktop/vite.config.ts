import path from "node:path";
import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

// Tauri expects a fixed dev port and its own error output.
export default defineConfig({
  plugins: [solid()],
  clearScreen: false,
  resolve: {
    alias: { "~": path.resolve(import.meta.dirname, "./src") },
  },
  server: { port: 1430, strictPort: true },
  build: { target: "es2021", outDir: "dist", emptyOutDir: true },
});