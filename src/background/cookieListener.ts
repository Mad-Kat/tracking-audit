import { pushCapture } from "./capture";

export const initCookieListener = (): void => {
  if (!chrome.cookies?.onChanged) return;

  chrome.cookies.onChanged.addListener((changeInfo) => {
    const c = changeInfo.cookie;
    if (!c) return;

    pushCapture(
      {
        category: "COOKIE_CHANGED",
        cause: changeInfo.cause,
        removed: !!changeInfo.removed,
        name: c.name,
        domain: c.domain,
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        session: !!c.session,
        expirationDate: c.expirationDate ?? null,
        value_length: (c.value ?? "").length,
        partitionKey: c.partitionKey ?? null,
        source: "cookies_api",
        timestamp: new Date().toISOString(),
      },
      "cookie",
    );
  });
};
