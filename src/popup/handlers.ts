import { isRecording, refresh } from "./render";
import { toggleBtn, exportBtn, clearBtn } from "./elements";

const onToggle = (): void => {
  if (isRecording) {
    chrome.runtime.sendMessage({ type: "stop_recording" }, refresh);
    return;
  }
  // Start recording, THEN reload the active tab so the capture begins
  // against a fresh page load (skips any DNS-prefetch/preconnect hints
  // Chrome may have fired while the user was typing the URL).
  chrome.runtime.sendMessage({ type: "start_recording" }, () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      if (tab?.id != null) chrome.tabs.reload(tab.id, { bypassCache: true });
      refresh();
      // Close the popup so the reloaded page gets focus immediately.
      window.close();
    });
  });
};

const onExport = (): void => {
  chrome.runtime.sendMessage(
    { type: "get_captures" },
    (response: { captures?: unknown[] } | null) => {
      if (!response?.captures) return;
      const blob = new Blob([response.captures.map((c) => JSON.stringify(c)).join("\n")], {
        type: "application/x-ndjson",
      });
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), {
        href: url,
        download: `tracker_capture_${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`,
      });
      a.click();
      URL.revokeObjectURL(url);
    },
  );
};

const onClear = (): void => {
  if (!confirm("Clear all captured data?")) return;
  chrome.runtime.sendMessage({ type: "clear" }, refresh);
};

export const initHandlers = (): void => {
  toggleBtn.addEventListener("click", onToggle);
  exportBtn.addEventListener("click", onExport);
  clearBtn.addEventListener("click", onClear);
};
