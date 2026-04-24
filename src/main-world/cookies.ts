import { callerFrames, emit } from "./utils";

const parseCookieAttrs = (parts: string[]): Record<string, unknown> =>
  Object.fromEntries(
    parts.map((p) => {
      const [k, ...v] = p.trim().split("=");
      return [k?.toLowerCase() ?? "unknown", v.length ? v.join("=") : true];
    }),
  );

export function tapDocumentCookie() {
  const descriptor =
    Object.getOwnPropertyDescriptor(Document.prototype, "cookie") ??
    Object.getOwnPropertyDescriptor(HTMLDocument.prototype, "cookie");

  if (!descriptor) {
    return;
  }

  Object.defineProperty(document, "cookie", {
    configurable: true,
    get() {
      return descriptor.get?.call(this);
    },
    set(value) {
      try {
        const [nameValue, ...attrParts] = String(value).split(";");
        const name = nameValue?.split("=")[0]?.trim();
        const attrs = parseCookieAttrs(attrParts);

        if (name === undefined || nameValue === undefined) {
          return;
        }

        emit("COOKIE_SET", {
          name,
          value_length: Math.max(0, nameValue.trim().length - name.length - 1),
          domain: attrs["domain"] ?? "(current)",
          path: attrs["path"] ?? "/",
          expires: attrs["expires"] ?? attrs["max-age"] ?? "(session)",
          secure: Boolean(attrs["secure"]),
          samesite: attrs["samesite"] ?? "(unset)",
          caller: callerFrames(),
        });
      } catch {}
      return descriptor.set?.call(this, value);
    },
  });
}
