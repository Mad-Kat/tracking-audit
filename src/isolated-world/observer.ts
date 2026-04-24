import { emit } from "./emit";
import { isFirstPartyUrl } from "./firstParty";

const handleScript = (node: HTMLScriptElement): void => {
  const src = node.src;
  if (!src || isFirstPartyUrl(src)) return;

  emit("SCRIPT_INJECTED", {
    src: src.slice(0, 300),
    async: node.async,
    defer: node.defer,
    first_party: false,
  });
};

const handleIframe = (node: HTMLIFrameElement): void => {
  const src = node.src || "(about:blank)";
  if (!isFirstPartyUrl(src)) {
    emit("IFRAME_INJECTED", {
      src: src.slice(0, 300),
      width: node.width,
      height: node.height,
    });
  }
};

export const initObserver = (): void => {
  const observer = new MutationObserver((mutations) => {
    for (const { addedNodes } of mutations) {
      for (const node of addedNodes) {
        if (node.nodeName === "SCRIPT") handleScript(node as HTMLScriptElement);
        else if (node.nodeName === "IFRAME") handleIframe(node as HTMLIFrameElement);
      }
    }
  });

  try {
    observer.observe(document.documentElement ?? document, { childList: true, subtree: true });
  } catch {}
};
