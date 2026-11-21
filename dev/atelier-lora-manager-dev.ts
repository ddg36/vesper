import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

// The development UI (:1420) must exercise the same original LoRA Manager
// as the Rust production proxy. This is a dev-only compatibility adapter for
// the currently running older Rust release, not a second LoRA Manager UI.
export function atelierLoraManagerDev(): Plugin {
  return {
    name: "atelier-lora-manager-dev",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const prefix = "/api/comfyui/atelier/manager/";
        if (!req.url?.startsWith(prefix)) return next();
        try {
          const requested = new URL(req.url, "http://127.0.0.1");
          const relative = requested.pathname.slice(prefix.length);
          const allowed = ["loras", "loras/", "loras_static/", "api/lm/",
            "checkpoints", "checkpoints/", "embeddings", "embeddings/",
            "other", "other/", "statistics", "statistics/"];
          if (relative.length > 1024 || relative.includes("..") ||
              relative.includes("\\") ||
              !allowed.some(p => relative === p ||
                (p.endsWith("/") && relative.startsWith(p)))) {
            res.statusCode = 404;
            res.end();
            return;
          }
          const apiBase = process.env.VESPER_API ?? "http://127.0.0.1:7780";
          const response = await fetch(new URL("/api/comfyui/status", apiBase), {
            headers: { cookie: req.headers.cookie ?? "" },
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw Error("ComfyUI settings unavailable");
          const status = await response.json() as { url?: string };
          if (!status.url || !/^https?:$/.test(new URL(status.url).protocol))
            throw Error("Invalid ComfyUI URL");

          const upstreamUrl = new URL("/" + relative + requested.search, status.url);
          const body: Buffer[] = [];
          let bytes = 0;
          for await (const chunk of req) {
            const part = Buffer.from(chunk);
            bytes += part.length;
            if (bytes > 16 * 1024 * 1024) {
              res.statusCode = 413;
              res.end();
              return;
            }
            body.push(part);
          }
          const upstream = await fetch(upstreamUrl, {
            method: req.method || "GET",
            headers: {
              ...(req.headers["content-type"]
                ? { "content-type": req.headers["content-type"] } : {}),
              ...(req.headers.accept ? { accept: req.headers.accept } : {}),
            },
            body: body.length ? Buffer.concat(body) : undefined,
            redirect: "manual",
            signal: AbortSignal.timeout(45000),
          } as RequestInit);
          res.statusCode = upstream.status;
          res.setHeader("Content-Type",
            upstream.headers.get("content-type") || "application/octet-stream");
          res.setHeader("Cache-Control", "no-store");
          if (relative === "loras" && upstream.ok) {
            const html = await upstream.text();
            const bridge = readFileSync(resolve(__dirname,
              "../app/ui/src/modules/comfyui/scripts/atelier-manager-bridge.ts"), "utf8");
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(html.replace("</body>", "<script>" + bridge + "</script></body>"));
            return;
          }
          res.end(Buffer.from(await upstream.arrayBuffer()));
        } catch (error) {
          res.statusCode = 502;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end("LoRA Manager is unavailable: " + String(error));
        }
      });
    },
  };
}
