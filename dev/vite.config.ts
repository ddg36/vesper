import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { resolve } from "path";
import { blueprints } from "./blueprints";
import { layouts } from "./layouts";
import { atelierLoraManagerDev } from "./atelier-lora-manager-dev";

export default defineConfig({
  plugins: [
    blueprints(),
    layouts(),
    preact(),
    atelierLoraManagerDev(),
    // ui/ is outside Vite's root: watch it so a new demo.tsx reaches the
    // gallery's import.meta.glob without a restart.
    { name: "watch-ui", configureServer: server => { server.watcher.add(resolve(__dirname, "../app/ui")); } },
    // Dev compatibility for an older running Rust release: expose ComfyUI's
    // real LoRA catalogue without rebuilding/restarting the live backend.
    // New Rust releases expose loras in /api/comfyui/atelier/models directly.
    {
      name: "atelier-lora-catalogue-dev",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const route = req.url?.split("?")[0];
          if (req.method !== "GET" || (route !== "/api/comfyui/atelier/loras" && route !== "/api/comfyui/atelier/lora-prompt" && route !== "/api/comfyui/atelier/lora-preview")) {
            return next();
          }
          try {
            const apiBase = process.env.VESPER_API ?? "http://127.0.0.1:7780";
            const statusResponse = await fetch(new URL("/api/comfyui/status", apiBase), {
              headers: { cookie: req.headers.cookie ?? "" },
              signal: AbortSignal.timeout(8000),
            });
            if (!statusResponse.ok) throw new Error("ComfyUI settings unavailable");
            const status = await statusResponse.json() as { url?: string; reachable?: boolean };
            if (!status.url || !/^https?:$/.test(new URL(status.url).protocol)) {
              throw new Error("Invalid ComfyUI URL");
            }
            if (route === "/api/comfyui/atelier/lora-prompt" || route === "/api/comfyui/atelier/lora-preview") {
              const name = new URL(req.url!, "http://localhost").searchParams.get("name") || "";
              if (!name || name.length > 512 || name.includes("..")) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "invalid_lora_name" }));
                return;
              }
              const search = name.replace(/\\/g, "/").split("/").pop()!.replace(/\.[^.]+$/, "");
              const modelsUrl = new URL("/api/lm/loras/list", status.url);
              modelsUrl.searchParams.set("search", search);
              modelsUrl.searchParams.set("limit", "100");
              const response = await fetch(modelsUrl, { signal: AbortSignal.timeout(12000) });
              if (!response.ok) throw new Error("LoRA Manager metadata unavailable");
              const result = await response.json() as any;
              const normalized = (s: string) => s.replace(/\\/g, "/").replace(/\.safetensors$/i, "").toLowerCase();
              const matches = (result.items || []).filter((item: any) => {
                if (typeof item.file_path !== "string") return false;
                const relative = [item.folder, item.file_name].filter(Boolean).join("/");
                return normalized(relative) === normalized(name);
              });
              if (matches.length !== 1) {
                res.statusCode = 404;
                res.end(JSON.stringify({ error: "lora_metadata_not_found" }));
                return;
              }
              const item = matches[0];
              if (route === "/api/comfyui/atelier/lora-preview") {
                const preview = item.preview_url;
                if (typeof preview !== "string" || !preview.startsWith("/api/lm/previews?")) {
                  res.statusCode = 404;
                  res.end();
                  return;
                }
                const previewResponse = await fetch(new URL(preview, status.url), {
                  signal: AbortSignal.timeout(12000),
                });
                if (!previewResponse.ok) {
                  res.statusCode = 404;
                  res.end();
                  return;
                }
                res.setHeader("Content-Type", previewResponse.headers.get("content-type") || "image/jpeg");
                res.setHeader("Cache-Control", "private, max-age=300");
                res.end(Buffer.from(await previewResponse.arrayBuffer()));
                return;
              }
              let tips: any = item.usage_tips || {};
              if (typeof tips === "string") {
                try { tips = JSON.parse(tips); } catch { tips = {}; }
              }
              const words = [
                tips.trainedWords, tips.trigger_words, tips.triggerWords,
                tips.activation_text, tips.activationText,
                item.civitai?.trainedWords, item.trainedWords, item.trigger_words,
              ].flatMap((entry: unknown) => Array.isArray(entry) ? entry : typeof entry === "string" ? [entry] : [])
                .filter((word: unknown): word is string => typeof word === "string")
                .map(word => word.trim()).filter(Boolean);
              const unique = [...new Set(words)];
              const prompt = unique.join(", ");
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ name, prompt, triggers: unique, base_model: item.base_model || "" }));
              return;
            }
            const infoResponse = await fetch(new URL("/object_info/LoraLoader", status.url), {
              signal: AbortSignal.timeout(12000),
            });
            if (!infoResponse.ok) throw new Error("ComfyUI LoRA catalogue unavailable");
            const info = await infoResponse.json() as any;
            const names = info?.LoraLoader?.input?.required?.lora_name?.[0];
            const loras = Array.isArray(names) ? names.filter((name): name is string => typeof name === "string").sort() : [];
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ loras }));
          } catch (error) {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "comfyui.loras_unavailable", detail: String(error) }));
          }
        });
      },
    },
  ],
  resolve: {
    alias: {
      "/ui": resolve(__dirname, "../app/ui"),
    },
  },
  optimizeDeps: {
    include: ["preact", "preact/hooks", "preact/jsx-runtime"],
  },
  server: {
    port: 1420,
    strictPort: true,
    // Only the app sources: vesper/ also holds users/ (DB, secrets).
    fs: { allow: [".", "../app/ui"] },
    // ui/ lives on an NTFS disk (fuseblk): its change events get lost (a file
    // replaced by `sed -i` or an editor is never seen again). Poll instead,
    // once a second: every change shows, a second late at most.
    watch: { usePolling: true, interval: 1000, ignored: ['**/users/**', '**/tmp/**'] },
    proxy: {
      "/api": { target: process.env.VESPER_API ?? "http://127.0.0.1:7780", ws: true },
    },
  },
  build: {
    outDir: resolve(__dirname, "../tmp/build/ui"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // Keep shared helpers out of feature vendors. Otherwise Rollup can
        // place Vite's preload helper in Mermaid and eagerly load its entire
        // diagram/terminal dependency graph from the application's entry.
        onlyExplicitManualChunks: true,
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return;
          if (id.includes('signalsmith-stretch')) return 'vendor-audio-stretch';
          if (id.includes('elkjs')) return 'vendor-elk';
          if (id.includes('mermaid') || id.includes('dagre') || id.includes('khroma') || id.includes('dompurify')) return 'vendor-mermaid';
          if (id.includes('cytoscape')) return 'vendor-cytoscape';
          if (id.includes('pdfjs-dist')) return 'vendor-pdf';
          if (id.includes('katex')) return 'vendor-katex';
          if (id.includes('@xterm') || id.includes('soundtouchjs')) return 'vendor-terminal';
          if (id.includes('d3') || id.includes('internmap') || id.includes('delaunator') || id.includes('robust-predicates')) return 'vendor-d3';
        },
      },
    },
  },
  clearScreen: false,
});
