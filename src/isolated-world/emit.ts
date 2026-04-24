export const emit = (category: string, detail: Record<string, unknown>): void => {
  try {
    chrome.runtime
      .sendMessage({
        type: "content_event",
        data: { category, page: location.href, ...detail },
      })
      .catch(() => {});
  } catch {}
  // Opt-in verbose logging: run `localStorage.trackingAuditDebug = '1'` in
  // the page console to enable per-event logs during live debugging.
  try {
    if (localStorage.getItem("trackingAuditDebug") === "1") {
      console.log(`%c[AUDIT:${category}]`, "color:#ff6600;font-weight:bold", detail);
    }
  } catch {}
};
