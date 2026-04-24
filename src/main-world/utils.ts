const TAG = "__trackingAuditEvent__";

export const emit = (category: string, detail: Record<string, unknown>) => {
  try {
    window.postMessage({ [TAG]: true, category, detail }, "*");
  } catch {}
};

export const callerFrames = () => {
  try {
    return (new Error().stack ?? "").split("\n").slice(2, 5).join(" | ").trim();
  } catch {
    return "";
  }
};
