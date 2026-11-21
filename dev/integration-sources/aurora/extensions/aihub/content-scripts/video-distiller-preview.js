/* Aurora Hub / Video Distiller module v1 – experimental embedded-preview appearance.
 * Integrated into Aurora Hub. This script runs ONLY in marked /embed/ frames hosted by a trusted local
 * Video Distiller page. Never executes on normal YouTube watch pages.
 * Browser permission allows modifying this frame's DOM; ordinary parent CSS
 * cannot cross origins. YouTube may change selectors and override the result.
 * This experiment may not comply with YouTube's embedded-player requirements.
 */
(() => {
  "use strict";
  if (window.top === window) return;
  const url = new URL(location.href);
  if (!/^\/embed\/[A-Za-z0-9_-]{11}$/.test(url.pathname)) return;
  if (url.searchParams.get("avd_preview") !== "1") return;

  const LOCAL_ORIGINS = new Set([
    "http://127.0.0.1:8765",
    "http://localhost:8765",
    // Reserved for the future Vesper UI module; no Vesper integration is live yet.
    "http://127.0.0.1:1420",
    "http://localhost:1420"
  ]);
  function trustedParentOrigin() {
    try {
      const ancestor = location.ancestorOrigins && location.ancestorOrigins[0];
      const referrer = document.referrer;
      const parentOrigin = ancestor
        ? new URL(ancestor).origin
        : referrer ? new URL(referrer).origin : "";
      return LOCAL_ORIGINS.has(parentOrigin) ? parentOrigin : "";
    } catch {
      return "";
    }
  }

  const CSS = [
    // Top chrome: title, profile, copy and share links.
    ".ytp-chrome-top",
    ".ytp-gradient-top",
    ".ytp-title",
    ".ytp-title-text",
    ".ytp-title-link",
    ".ytp-title-channel",
    ".ytp-share-button",
    ".ytp-watch-later-button",
    // Bottom chrome / YouTube badge.
    ".ytp-chrome-bottom",
    ".ytp-gradient-bottom",
    ".ytp-youtube-button",
    ".ytp-watermark",
    // In-player banners, interstitials and end-screen suggestions.
    ".ytp-cards-button",
    ".ytp-cards-teaser",
    ".ytp-pause-overlay",
    ".ytp-ce-element",
    ".ytp-endscreen-content",
    ".ytp-show-tiles",
    ".ytp-bezel",
    ".ytp-large-play-button",
    ".ytp-paid-content-overlay",
    ".ytp-autonav-toggle-button",
    // YouTube 2026 embedded player also uses ytm* components.
    ".ytmVideoInfoOverlay",
    ".ytmVideoInfoVideoTitleContainer",
    ".ytmVideoInfoVideoTitle",
    ".ytmVideoInfoChannelInfo",
    ".ytmFullscreenRelatedVideosEntryPointViewModelHost",
    ".ytmFullscreenRelatedVideosEntryPointViewModelButton",
    "[class*='ytmVideoInfo']",
    "[class*='ytmFullscreenRelatedVideos']",
    "[class*='ytmPlayPauseButton']",
    "[class*='ytmPlayerControls']",
    "[class*='ytmShareButton']"
  ].join(",");

  function install() {
    const parentOrigin = trustedParentOrigin();
    const root = document.documentElement;
    // Do not treat the URL's ?origin parameter as proof of actual ancestry.
    if (!parentOrigin || !root) return false;
    if (document.getElementById("avd-private-preview-css")) return true;
    root.classList.add("avd-private-preview");
    const style = document.createElement("style");
    style.id = "avd-private-preview-css";
    style.textContent = CSS + "{display:none!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important}";
    root.appendChild(style);

    // Inform the parent that the extension (not the website) installed styles.
    try {
      window.parent.postMessage({
        type: "AVD_PREVIEW_EXTENSION_READY", version: 1
      }, parentOrigin);
    } catch {}
    return true;
  }
  // document_start can precede the availability of ancestorOrigins/referrer.
  let enabled = true;
  let attempts = 0;
  let retryTimer = null;
  function applyWhenReady() {
    retryTimer = null;
    if (!enabled) return;
    if (install()) return;
    if (++attempts < 30) retryTimer = setTimeout(applyWhenReady, 250);
  }
  function applyAddonState(states) {
    enabled = !states || states.addonVideoDistillerPreview !== false;
    if (!enabled) {
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      document.getElementById("avd-private-preview-css")?.remove();
      document.documentElement?.classList.remove("avd-private-preview");
      return;
    }
    attempts = 0;
    if (retryTimer !== null) clearTimeout(retryTimer);
    applyWhenReady();
  }
  document.addEventListener("DOMContentLoaded", () => {
    if (enabled && !document.getElementById("avd-private-preview-css")) applyWhenReady();
  }, { once: true });
  try {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg?.type === "AURORA_ADDONS") applyAddonState(msg.states);
    });
    chrome.runtime.sendMessage({ type: "AURORA_ADDONS_GET" }, response => {
      if (chrome.runtime.lastError) { applyAddonState(null); return; }
      applyAddonState(response?.states);
    });
  } catch {
    applyAddonState(null);
  }
})();