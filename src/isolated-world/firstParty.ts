// eTLD+1 approximation: last two hostname labels.
export const firstPartyHost = (() => {
  const parts = location.hostname.split(".");
  return parts.length <= 2 ? location.hostname : parts.slice(-2).join(".");
})();

export const isFirstPartyUrl = (src: string): boolean => {
  if (!src || src === "(inline)") return false;
  try {
    const host = new URL(src, location.origin).hostname;
    return host === firstPartyHost || host.endsWith(`.${firstPartyHost}`);
  } catch {
    return false;
  }
};
