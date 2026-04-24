import { emit } from "./utils";

type DataLayerItem = Record<string, unknown>;

const resolveEvent = (item: DataLayerItem): string => {
  if ("gtm.start" in item) return "gtm.start";
  return String(item["event"] ?? "(no event)");
};

const emitItem = (item: DataLayerItem): void => {
  try {
    emit("DATALAYER_PUSH", {
      event: resolveEvent(item),
      keys: Object.keys(item).join(", "),
      preview: JSON.stringify(item).slice(0, 300),
    });
  } catch {}
};

const instrument = (arr: DataLayerItem[]): DataLayerItem[] => {
  const { push } = Array.prototype;

  Object.defineProperty(arr, "push", {
    writable: true,
    configurable: true,
    value: function (...args: DataLayerItem[]): number {
      for (const arg of args) {
        try {
          if (arg && typeof arg === "object") emitItem(arg);
          else if (typeof arg === "function")
            emit("DATALAYER_PUSH", { event: "(function)", keys: "", preview: "" });
        } catch {}
      }
      return push.apply(this, args);
    },
  });

  return arr;
};

export const tapDataLayer = () => {
  try {
    let dataLayer = instrument(Array.isArray(window.dataLayer) ? window.dataLayer : []);

    Object.defineProperty(window, "dataLayer", {
      configurable: true,
      get: () => dataLayer,
      set(v) {
        const arr: DataLayerItem[] = Array.isArray(v) ? v : [];
        dataLayer = instrument(arr);
        for (const item of arr) {
          if (item && typeof item === "object") emitItem(item);
        }
      },
    });
  } catch {}
};
