import { emit } from "./emit";

const PAGE_HOOK_TAG = "__trackingAuditEvent__";

export const initBridge = (): void => {
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data as Record<string, unknown> | null;
    if (!msg?.[PAGE_HOOK_TAG]) return;
    emit(msg["category"] as string, (msg["detail"] as Record<string, unknown>) ?? {});
  });
};
