import { refresh } from "./popup/render";
import { totalCount } from "./popup/elements";
import { initHandlers } from "./popup/handlers";

initHandlers();

chrome.runtime.onMessage.addListener((message: { type: string; total?: number }) => {
  if (message.type === "new_capture" && message.total != null) {
    totalCount.textContent = String(message.total);
    if (message.total % 10 === 0) refresh();
  }
});

refresh();
