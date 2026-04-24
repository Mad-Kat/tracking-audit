import { state, resetDiag } from "./state";
import { persistState } from "./persist";
import { pushCapture, updateBadge } from "./capture";

export const initMessageHandler = (): void => {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message.type) {
      case "start_recording":
        state.isRecording = true;
        state.startTime = new Date().toISOString();
        state.captures = [];
        resetDiag();
        updateBadge();
        persistState();
        sendResponse({ ok: true });
        break;

      case "stop_recording":
        state.isRecording = false;
        updateBadge();
        persistState();
        sendResponse({ ok: true });
        break;

      case "get_state":
        sendResponse({
          isRecording: state.isRecording,
          startTime: state.startTime,
          captureCount: state.captures.length,
          diag: state.diag,
          webRequestHasFired: state.webRequestHasFired,
          hasAllUrlsPermission: state.hasAllUrlsPermission,
        });
        break;

      case "get_captures":
        sendResponse({ captures: state.captures });
        break;

      case "clear":
        state.captures = [];
        state.startTime = null;
        updateBadge();
        sendResponse({ ok: true });
        break;

      case "content_event":
        pushCapture(
          {
            ...message.data,
            source: "content_script",
            timestamp: new Date().toISOString(),
          },
          "content",
        );
        sendResponse({ ok: true });
        break;

      default:
        sendResponse({ error: "unknown message type" });
    }
  });
};
