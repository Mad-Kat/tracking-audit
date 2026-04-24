import { emit } from "./utils";

const resolveUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  if (input instanceof Request) return input.url;
  return "";
};

export const tapFetch = (): void => {
  try {
    const { fetch: origFetch } = window;

    window.fetch = function (input, init) {
      try {
        if (init?.attributionReporting) {
          emit("PRIVACY_SANDBOX_FETCH", {
            url: resolveUrl(input).slice(0, 300),
            attributionReporting: init.attributionReporting,
          });
        }
      } catch {}
      return origFetch.call(this, input, init);
    };
  } catch {}
};
