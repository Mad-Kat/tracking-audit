import { state, type CaptureRecord } from "./state";
import { maybePersist } from "./persist";

export const updateBadge = (): void => {
  const n = state.captures.length;
  chrome.action.setBadgeText({ text: n === 0 ? "" : String(n) });
  chrome.action.setBadgeBackgroundColor({
    color: state.isRecording ? "#cc0000" : "#888888",
  });
};

type Kind = "network" | "cookie" | "content";

const counterKey: Record<Kind, keyof typeof state.diag> = {
  network: "networkCaptures",
  cookie: "cookieEvents",
  content: "contentEvents",
};

export const pushCapture = (record: CaptureRecord, kind: Kind): void => {
  if (!state.isRecording) return;
  state.diag[counterKey[kind]]++;
  state.captures.push(record);
  maybePersist();
  updateBadge();
  chrome.runtime
    .sendMessage({ type: "new_capture", record, total: state.captures.length })
    .catch(() => {});
};
