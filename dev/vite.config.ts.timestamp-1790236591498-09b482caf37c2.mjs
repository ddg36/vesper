// vite.config.ts
import { defineConfig } from "file:///media/almacen/deml/Downloads/core_instruction/aurora/vesper/dev/node_modules/vite/dist/node/index.js";
import preact from "file:///media/almacen/deml/Downloads/core_instruction/aurora/vesper/dev/node_modules/@preact/preset-vite/dist/esm/index.mjs";
import { resolve } from "path";
var __vite_injected_original_dirname = "/media/almacen/deml/Downloads/core_instruction/aurora/vesper/dev";
var vite_config_default = defineConfig({
  plugins: [
    preact(),
    // ui/ is outside Vite's root: watch it so a new demo.tsx reaches the
    // gallery's import.meta.glob without a restart.
    { name: "watch-ui", configureServer: (server) => {
      server.watcher.add(resolve(__vite_injected_original_dirname, "../ui"));
    } }
  ],
  resolve: {
    alias: {
      "/ui": resolve(__vite_injected_original_dirname, "../ui")
    }
  },
  optimizeDeps: {
    include: ["preact", "preact/hooks", "preact/jsx-runtime"]
  },
  server: {
    port: 1420,
    strictPort: true,
    // Only the app sources: vesper/ also holds data/ (DB, secrets).
    fs: { allow: [".", "../ui"] },
    proxy: {
      "/api": { target: "http://127.0.0.1:7780", ws: true }
    }
  },
  clearScreen: false
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvbWVkaWEvYWxtYWNlbi9kZW1sL0Rvd25sb2Fkcy9jb3JlX2luc3RydWN0aW9uL2F1cm9yYS92ZXNwZXIvZGV2XCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvbWVkaWEvYWxtYWNlbi9kZW1sL0Rvd25sb2Fkcy9jb3JlX2luc3RydWN0aW9uL2F1cm9yYS92ZXNwZXIvZGV2L3ZpdGUuY29uZmlnLnRzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9tZWRpYS9hbG1hY2VuL2RlbWwvRG93bmxvYWRzL2NvcmVfaW5zdHJ1Y3Rpb24vYXVyb3JhL3Zlc3Blci9kZXYvdml0ZS5jb25maWcudHNcIjtpbXBvcnQgeyBkZWZpbmVDb25maWcgfSBmcm9tIFwidml0ZVwiO1xuaW1wb3J0IHByZWFjdCBmcm9tIFwiQHByZWFjdC9wcmVzZXQtdml0ZVwiO1xuaW1wb3J0IHsgcmVzb2x2ZSB9IGZyb20gXCJwYXRoXCI7XG5cbmV4cG9ydCBkZWZhdWx0IGRlZmluZUNvbmZpZyh7XG4gIHBsdWdpbnM6IFtcbiAgICBwcmVhY3QoKSxcbiAgICAvLyB1aS8gaXMgb3V0c2lkZSBWaXRlJ3Mgcm9vdDogd2F0Y2ggaXQgc28gYSBuZXcgZGVtby50c3ggcmVhY2hlcyB0aGVcbiAgICAvLyBnYWxsZXJ5J3MgaW1wb3J0Lm1ldGEuZ2xvYiB3aXRob3V0IGEgcmVzdGFydC5cbiAgICB7IG5hbWU6IFwid2F0Y2gtdWlcIiwgY29uZmlndXJlU2VydmVyOiBzZXJ2ZXIgPT4geyBzZXJ2ZXIud2F0Y2hlci5hZGQocmVzb2x2ZShfX2Rpcm5hbWUsIFwiLi4vdWlcIikpOyB9IH0sXG4gIF0sXG4gIHJlc29sdmU6IHtcbiAgICBhbGlhczoge1xuICAgICAgXCIvdWlcIjogcmVzb2x2ZShfX2Rpcm5hbWUsIFwiLi4vdWlcIiksXG4gICAgfSxcbiAgfSxcbiAgb3B0aW1pemVEZXBzOiB7XG4gICAgaW5jbHVkZTogW1wicHJlYWN0XCIsIFwicHJlYWN0L2hvb2tzXCIsIFwicHJlYWN0L2pzeC1ydW50aW1lXCJdLFxuICB9LFxuICBzZXJ2ZXI6IHtcbiAgICBwb3J0OiAxNDIwLFxuICAgIHN0cmljdFBvcnQ6IHRydWUsXG4gICAgLy8gT25seSB0aGUgYXBwIHNvdXJjZXM6IHZlc3Blci8gYWxzbyBob2xkcyBkYXRhLyAoREIsIHNlY3JldHMpLlxuICAgIGZzOiB7IGFsbG93OiBbXCIuXCIsIFwiLi4vdWlcIl0gfSxcbiAgICBwcm94eToge1xuICAgICAgXCIvYXBpXCI6IHsgdGFyZ2V0OiBcImh0dHA6Ly8xMjcuMC4wLjE6Nzc4MFwiLCB3czogdHJ1ZSB9LFxuICAgIH0sXG4gIH0sXG4gIGNsZWFyU2NyZWVuOiBmYWxzZSxcbn0pO1xuIl0sCiAgIm1hcHBpbmdzIjogIjtBQUFrWCxTQUFTLG9CQUFvQjtBQUMvWSxPQUFPLFlBQVk7QUFDbkIsU0FBUyxlQUFlO0FBRnhCLElBQU0sbUNBQW1DO0FBSXpDLElBQU8sc0JBQVEsYUFBYTtBQUFBLEVBQzFCLFNBQVM7QUFBQSxJQUNQLE9BQU87QUFBQTtBQUFBO0FBQUEsSUFHUCxFQUFFLE1BQU0sWUFBWSxpQkFBaUIsWUFBVTtBQUFFLGFBQU8sUUFBUSxJQUFJLFFBQVEsa0NBQVcsT0FBTyxDQUFDO0FBQUEsSUFBRyxFQUFFO0FBQUEsRUFDdEc7QUFBQSxFQUNBLFNBQVM7QUFBQSxJQUNQLE9BQU87QUFBQSxNQUNMLE9BQU8sUUFBUSxrQ0FBVyxPQUFPO0FBQUEsSUFDbkM7QUFBQSxFQUNGO0FBQUEsRUFDQSxjQUFjO0FBQUEsSUFDWixTQUFTLENBQUMsVUFBVSxnQkFBZ0Isb0JBQW9CO0FBQUEsRUFDMUQ7QUFBQSxFQUNBLFFBQVE7QUFBQSxJQUNOLE1BQU07QUFBQSxJQUNOLFlBQVk7QUFBQTtBQUFBLElBRVosSUFBSSxFQUFFLE9BQU8sQ0FBQyxLQUFLLE9BQU8sRUFBRTtBQUFBLElBQzVCLE9BQU87QUFBQSxNQUNMLFFBQVEsRUFBRSxRQUFRLHlCQUF5QixJQUFJLEtBQUs7QUFBQSxJQUN0RDtBQUFBLEVBQ0Y7QUFBQSxFQUNBLGFBQWE7QUFDZixDQUFDOyIsCiAgIm5hbWVzIjogW10KfQo=
