import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { resolve } from "path";
import { blueprints } from "./blueprints";

export default defineConfig({
  plugins: [
    blueprints(),
    preact(),
    // ui/ is outside Vite's root: watch it so a new demo.tsx reaches the
    // gallery's import.meta.glob without a restart.
    { name: "watch-ui", configureServer: server => { server.watcher.add(resolve(__dirname, "../ui")); } },
  ],
  resolve: {
    alias: {
      "/ui": resolve(__dirname, "../ui"),
    },
  },
  optimizeDeps: {
    include: ["preact", "preact/hooks", "preact/jsx-runtime"],
  },
  server: {
    port: 1420,
    strictPort: true,
    // Only the app sources: vesper/ also holds data/ (DB, secrets).
    fs: { allow: [".", "../ui"] },
    proxy: {
      "/api": { target: "http://127.0.0.1:7780", ws: true },
    },
  },
  clearScreen: false,
});
