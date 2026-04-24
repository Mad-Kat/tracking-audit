import { state, type CaptureRecord } from "./background/state";
import { updateBadge } from "./background/capture";
import { initWebRequest } from "./background/webRequest";
import { initCookieListener } from "./background/cookieListener";
import { initMessageHandler } from "./background/messages";

console.log("[AUDIT BG] service worker startup at", new Date().toISOString());

chrome.permissions.contains({ origins: ["<all_urls>"] }, (granted) => {
  state.hasAllUrlsPermission = !!granted;
});

// Auto-restore state after service worker restart.
// MV3 service workers can be killed and restarted at any time.
chrome.storage.session.get(["isRecording", "captures", "startTime"], (data) => {
  if (data?.isRecording) {
    state.isRecording = true;
    state.startTime = (data["startTime"] as string | null) ?? null;
    state.captures = (data["captures"] as CaptureRecord[] | null) ?? [];
    updateBadge();
  }
});

initWebRequest();
initCookieListener();
initMessageHandler();
