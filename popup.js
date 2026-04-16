const toggleBtn = document.getElementById("toggleBtn");
const exportBtn = document.getElementById("exportBtn");
const clearBtn = document.getElementById("clearBtn");
const totalCount = document.getElementById("totalCount");
const breakdownEl = document.getElementById("breakdown");
const diagEl = document.getElementById("diag");

let isRecording = false;

function render(state) {
  if (!state) return;
  isRecording = state.isRecording;
  totalCount.textContent = state.captureCount;
  toggleBtn.textContent = isRecording ? "Stop" : "Reload & Start";
  toggleBtn.className = isRecording ? "recording" : "primary";

  const d = state.diag || {};
  const breakdown = [
    ["network (3rd-party)", d.networkCaptures || 0],
    ["cookies (chrome API)", d.cookieEvents || 0],
    ["page events (content)", d.contentEvents || 0],
  ];
  breakdownEl.innerHTML = breakdown
    .map(([k, v]) => `<div class="row"><span>${k}</span><span>${v}</span></div>`)
    .join("");

  const lifetime = state.lifetimeRequestEvents ?? 0;
  const pending = state.pendingRequestCount ?? 0;
  const regErr = state.listenerRegistrationError;
  const permGranted = state.hasAllUrlsPermission;

  let msg = `lifetime-webReq ${lifetime} · pending ${pending}`;
  diagEl.classList.remove("warn");
  if (regErr) {
    msg = `listener error: ${regErr}`;
    diagEl.classList.add("warn");
  } else if (permGranted === false) {
    msg = '<all_urls> not granted — chrome://extensions → Details → Site access → "On all sites"';
    diagEl.classList.add("warn");
  } else if (isRecording && lifetime === 0) {
    msg += " · webRequest not firing yet — refresh the tab";
    diagEl.classList.add("warn");
  }
  diagEl.textContent = msg;
}

function refresh() {
  chrome.runtime.sendMessage({ type: "get_state" }, render);
}

toggleBtn.addEventListener("click", () => {
  if (isRecording) {
    chrome.runtime.sendMessage({ type: "stop_recording" }, refresh);
    return;
  }
  // Start recording, THEN reload the active tab so the capture begins
  // against a fresh page load (skips any DNS-prefetch/preconnect hints
  // Chrome may have fired while the user was typing the URL).
  chrome.runtime.sendMessage({ type: "start_recording" }, () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (tab && tab.id != null) {
        chrome.tabs.reload(tab.id, { bypassCache: true });
      }
      refresh();
      // Close the popup so the reloaded page gets focus immediately.
      window.close();
    });
  });
});

exportBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "get_captures" }, (response) => {
    if (!response || !response.captures) return;
    const blob = new Blob(
      [response.captures.map((c) => JSON.stringify(c)).join("\n")],
      { type: "application/x-ndjson" }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tracker_capture_${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  });
});

clearBtn.addEventListener("click", () => {
  if (!confirm("Clear all captured data?")) return;
  chrome.runtime.sendMessage({ type: "clear" }, refresh);
});

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "new_capture") {
    totalCount.textContent = message.total;
    if (message.total % 10 === 0 || message.total <= 5) refresh();
  }
});

refresh();
setInterval(() => { if (isRecording) refresh(); }, 3000);
