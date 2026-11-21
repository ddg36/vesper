// vesper's bridge: the vesper app that shows ComfyUI in a frame opens a workflow
// here (API format, ComfyUI's own loader) and takes the one on the canvas back
// (ComfyUI's own graphToPrompt: any graph, its extensions' links too). Only the
// page framing ComfyUI, on this machine, is heard. It listens as soon as the
// script loads (another extension failing in its setup cannot stop it).
import { app } from "../../scripts/app.js";

// Only the localhost Vesper parent may control the embedded editor.
const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

async function loadWorkflow(workflow, name) {
  if (Array.isArray(workflow?.nodes)) {
    await app.loadGraphData(workflow);
  } else {
    await app.loadApiJson(workflow, name || "vesper");
  }
}

if (window.parent !== window) {
  window.addEventListener("message", async (event) => {
    const m = event.data;
    if (event.source !== window.parent || !LOCAL.test(event.origin) || m?.vesper !== 1) return;
    const reply = (data) => event.source.postMessage({ vesper: 1, id: m.id, ...data }, event.origin);
    try {
      if (m.type === "ping") reply({ type: "pong", ready: Boolean(app.graph) });
      else if (m.type === "load") {
        await loadWorkflow(m.workflow, m.name);
        reply({ type: "loaded" });
      } else if (m.type === "take") reply({ type: "workflow", workflow: (await app.graphToPrompt()).output });
    } catch (e) {
      reply({ type: "error", error: String(e?.message ?? e) });
    }
  });
  window.parent.postMessage({ vesper: 1, type: "ready" }, "*");
}

// A workflow vesper left for the next ComfyUI that starts (its "Open in ComfyUI"): userdata
// vesper-open.json, taken once (deleted) and only when fresh, opened when ComfyUI has started
// (its own last workflow restored first, then this one over it). In the frame or a tab of its own.
let opened = false;
const openLeft = async () => {
  if (opened) return;
  opened = true;
  const res = await fetch("/api/userdata/vesper-open.json").catch(() => null);
  if (!res?.ok) return;
  const left = await res.json().catch(() => null);
  await fetch("/api/userdata/vesper-open.json", { method: "DELETE" }).catch(() => {});
  if (!left?.workflow || Date.now() - (left.at ?? 0) > 5 * 60_000) return;
  for (let i = 0; i < 60; i++) {
    try {
      await loadWorkflow(left.workflow, left.name);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
};

app.registerExtension({
  name: "vesper.bridge",
  async setup() {
    await openLeft();
  },
});
// Another extension failing in its own setup must not keep it closed.
setTimeout(openLeft, 60_000);
