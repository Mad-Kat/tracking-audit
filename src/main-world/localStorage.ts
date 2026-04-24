import { callerFrames, emit } from "./utils";

type StorageType = "local" | "session" | "other";

const storageType = (storage: Storage): StorageType => {
  if (storage === localStorage) return "local";
  if (storage === sessionStorage) return "session";
  return "other";
};

export const tapStorage = () => {
  try {
    const { setItem, removeItem } = Storage.prototype;

    Storage.prototype.setItem = function (key: string, value: string): void {
      try {
        const type = storageType(this);
        const str = String(value);

        if (type === "local") {
          emit("LOCALSTORAGE_SET", {
            key,
            value_preview: str.slice(0, 200),
            value_length: str.length,
            caller: callerFrames(),
          });
        } else if (type === "session") {
          emit("SESSIONSTORAGE_SET", {
            key,
            value_length: str.length,
            caller: callerFrames(),
          });
        }
      } catch {}
      return setItem.call(this, key, value);
    };

    Storage.prototype.removeItem = function (key: string): void {
      try {
        if (storageType(this) === "local") {
          emit("LOCALSTORAGE_REMOVE", { key });
        }
      } catch {}
      return removeItem.call(this, key);
    };
  } catch {}
};
