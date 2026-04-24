import { toggleBtn, totalCount, breakdownEl, diagEl } from "./elements";

export let isRecording = false;

interface State {
  isRecording: boolean;
  captureCount: number;
  diag?: Record<string, number>;
  webRequestHasFired?: boolean;
  hasAllUrlsPermission?: boolean;
}

const warning = (state: State): string | null => {
  if (state.hasAllUrlsPermission === false) {
    return '<all_urls> not granted — chrome://extensions → Details → Site access → "On all sites"';
  }
  if (state.isRecording && !state.webRequestHasFired) {
    return "webRequest not firing yet — refresh the tab";
  }
  return null;
};

export const render = (state: State | null): void => {
  if (!state) return;

  isRecording = state.isRecording;
  totalCount.textContent = String(state.captureCount);
  toggleBtn.textContent = isRecording ? "Stop" : "Reload & Start";
  toggleBtn.className = isRecording ? "recording" : "primary";

  const d = state.diag ?? {};
  breakdownEl.innerHTML = (
    [
      ["network (3rd-party)", d["networkCaptures"] ?? 0],
      ["cookies (chrome API)", d["cookieEvents"] ?? 0],
      ["page events (content)", d["contentEvents"] ?? 0],
    ] as [string, number][]
  )
    .map(([k, v]) => `<div class="row"><span>${k}</span><span>${v}</span></div>`)
    .join("");

  const msg = warning(state);
  diagEl.textContent = msg ?? "";
  diagEl.hidden = msg === null;
};

export const refresh = (): void => {
  chrome.runtime.sendMessage({ type: "get_state" }, render);
};
