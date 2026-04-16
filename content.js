/**
 * Content Script (ISOLATED world) — bridge + DOM monitoring
 *
 * Two jobs:
 *   1. Listen for window.postMessage events from page-hooks.js (MAIN world)
 *      and forward them to the background service worker. JS-API hooks have
 *      to live in MAIN world because ISOLATED-world prototype modifications
 *      don't affect page code.
 *   2. Run a MutationObserver for <script>/<iframe> injections. DOM mutations
 *      are observable from ISOLATED world since the DOM is shared.
 */
(function () {
  "use strict";

  const PAGE_HOOK_TAG = "__trackingAuditEvent__";

  // eTLD+1 approximation: last two hostname labels.
  const firstPartyHost = (() => {
    const parts = location.hostname.split(".");
    if (parts.length <= 2) return location.hostname;
    return parts.slice(-2).join(".");
  })();

  // Brand label = first part of eTLD+1 (e.g. "galaxus" from "galaxus.ch").
  // Used to treat cross-TLD sibling domains (galaxus.ch ↔ galaxus.com) as
  // same-site. Fallback to host-only match when brand is too generic.
  const firstPartyBrand = (() => {
    const parts = firstPartyHost.split(".");
    return parts.length >= 2 ? parts[parts.length - 2] : null;
  })();

  // Overly generic brand labels that would falsely mark trackers as 1P.
  const GENERIC_BRANDS = new Set([
    "www", "app", "api", "cdn", "static", "assets", "shop", "store",
    "blog", "news", "mail", "login", "auth", "admin", "portal", "dev",
  ]);

  function isFirstPartyUrl(src) {
    if (!src || src === "(inline)") return false;
    try {
      const u = new URL(src, location.origin);
      const host = u.hostname;
      if (host === firstPartyHost || host.endsWith("." + firstPartyHost)) return true;
      if (!firstPartyBrand || GENERIC_BRANDS.has(firstPartyBrand)) return false;
      // Registrable brand of this URL = label before the final TLD label.
      const parts = host.split(".");
      if (parts.length < 2) return false;
      const brand = parts[parts.length - 2];
      return brand === firstPartyBrand;
    } catch { return false; }
  }

  function emit(category, detail) {
    try {
      chrome.runtime.sendMessage({
        type: "content_event",
        data: { category, page: location.href, ...detail },
      }).catch(() => {});
    } catch {}
    // Opt-in verbose logging: run `localStorage.trackingAuditDebug = '1'` in
    // the page console to enable per-event logs during live debugging.
    try {
      if (localStorage.getItem("trackingAuditDebug") === "1") {
        console.log(`%c[AUDIT:${category}]`, "color:#ff6600;font-weight:bold", detail);
      }
    } catch {}
  }

  // ─── Bridge: MAIN-world postMessage → background ──────────────
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || !msg[PAGE_HOOK_TAG]) return;
    emit(msg.category, msg.detail || {});
  });

  // ─── MutationObserver: scripts & iframes ──────────────────────
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeName === "SCRIPT") {
          const src = node.src || "(inline)";
          const thirdParty = src !== "(inline)" && !isFirstPartyUrl(src);
          // Skip first-party bundles entirely — they swamp the log.
          // Inline <script> only recorded when large enough to be interesting.
          if (thirdParty) {
            emit("SCRIPT_INJECTED", {
              src: src.substring(0, 300),
              async: node.async,
              defer: node.defer,
              first_party: false,
            });
          } else if (src === "(inline)" && node.textContent && node.textContent.length > 200) {
            emit("INLINE_SCRIPT", {
              preview: node.textContent.substring(0, 200),
              length: node.textContent.length,
            });
          }
        } else if (node.nodeName === "IFRAME") {
          const src = node.src || "(about:blank)";
          if (!isFirstPartyUrl(src)) {
            emit("IFRAME_INJECTED", {
              src: String(src).substring(0, 300),
              width: node.width,
              height: node.height,
            });
          }
        }
      }
    }
  });
  try {
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
  } catch {}

  emit("SETUP", {
    message: "TrackerAudit content bridge initialized",
    first_party_host: firstPartyHost,
    first_party_brand: firstPartyBrand,
  });
})();
