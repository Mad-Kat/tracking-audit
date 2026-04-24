import { emit } from "./utils";

const wrapGtag = (fn: (...args: unknown[]) => void) =>
  function (this: unknown, ...args: unknown[]) {
    try {
      if (args[0] === "consent") {
        emit("CONSENT_UPDATE", { action: args[1], params: args[2] });
      }
    } catch {}
    return fn.apply(this, args);
  };

export const tapGtagConsent = (): void => {
  try {
    if (typeof window.gtag === "function") {
      window.gtag = wrapGtag(window.gtag);
      return;
    }

    let _gtag: Window["gtag"];

    Object.defineProperty(window, "gtag", {
      configurable: true,
      get: () => _gtag,
      set(fn: unknown) {
        _gtag =
          typeof fn === "function"
            ? wrapGtag(fn as (...args: unknown[]) => void)
            : (fn as Window["gtag"]);
      },
    });
  } catch {}
};
