import { ADTECH_URL_PATTERNS } from "./constants";
import { state } from "./state";
import {
  isSameSite,
  shouldSkipType,
  decodeRequestBody,
  parseFormUrlencoded,
  parseQueryParams,
  parseSetCookieHeader,
} from "./utils";
import { pushCapture } from "./capture";

export const initWebRequest = (): void => {
  // 1. Capture request body
  // NOTE: always registered unconditionally — in MV3, the SW can wake before
  // the async storage restore reseats isRecording. Gate is at onCompleted.
  chrome.webRequest.onBeforeRequest.addListener(
    (details) => {
      state.webRequestHasFired = true;

      if (details.type === "main_frame") return;
      if (shouldSkipType(details.type)) return;
      if (details.url.startsWith("chrome-extension://")) return;

      let url: URL;
      try {
        url = new URL(details.url);
      } catch {
        return;
      }
      const hostname = url.hostname;

      let initiatorHost: string | null = null;
      if (details.initiator) {
        try {
          initiatorHost = new URL(details.initiator).hostname;
        } catch {}
      }
      if (initiatorHost && isSameSite(hostname, initiatorHost)) return;

      const bodyInfo = decodeRequestBody(
        details.requestBody as Parameters<typeof decodeRequestBody>[0],
      );

      state.pendingRequests.set(details.requestId, {
        timestamp: new Date().toISOString(),
        method: details.method,
        url: details.url,
        host: hostname,
        path: url.pathname,
        query_params: parseQueryParams(details.url),
        tabId: details.tabId,
        type: details.type,
        ...bodyInfo,
        request_headers: {},
        response_status: null,
        response_headers: {},
      });
      return undefined;
    },
    { urls: ADTECH_URL_PATTERNS },
    ["requestBody"],
  );

  // 2. Capture request headers
  chrome.webRequest.onSendHeaders.addListener(
    (details) => {
      const pending = state.pendingRequests.get(details.requestId);
      if (!pending) return;

      const headers: Record<string, string> = {};
      for (const h of details.requestHeaders ?? []) {
        headers[h.name.toLowerCase()] = h.value ?? "";
      }
      pending["request_headers"] = headers;

      if (headers["cookie"]) {
        pending["cookies_sent"] = headers["cookie"].split(";").map((c) => c.trim().split("=")[0]);
      }

      const contentType = headers["content-type"] ?? "";
      if (
        contentType.startsWith("application/x-www-form-urlencoded") &&
        pending["bodyType"] === "text" &&
        typeof pending["body"] === "string"
      ) {
        pending["bodyDecoded"] = parseFormUrlencoded(pending["body"] as string);
        pending["bodyType"] = "formUrlencoded";
      }
    },
    { urls: ADTECH_URL_PATTERNS },
    ["requestHeaders", "extraHeaders"],
  );

  // 3. Capture response headers
  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      const pending = state.pendingRequests.get(details.requestId);
      if (!pending) return;

      const headers: Record<string, string> = {};
      const setCookies: string[] = [];
      const privacySandbox: Record<string, unknown> = {};

      for (const h of details.responseHeaders ?? []) {
        const name = h.name.toLowerCase();
        if (name === "set-cookie") {
          setCookies.push(h.value ?? "");
        } else {
          headers[name] = h.value ?? "";
        }
        if (name === "attribution-reporting-register-trigger") {
          privacySandbox["register_trigger"] = h.value;
          try {
            privacySandbox["register_trigger_parsed"] = JSON.parse(h.value ?? "");
          } catch {}
        }
        if (name === "attribution-reporting-register-source") {
          privacySandbox["register_source"] = h.value;
          try {
            privacySandbox["register_source_parsed"] = JSON.parse(h.value ?? "");
          } catch {}
        }
      }

      pending["response_status"] = details.statusCode;
      pending["response_headers"] = headers;
      if (setCookies.length) pending["set_cookies"] = setCookies.map(parseSetCookieHeader);
      if (Object.keys(privacySandbox).length) pending["privacy_sandbox"] = privacySandbox;
      return undefined;
    },
    { urls: ADTECH_URL_PATTERNS },
    ["responseHeaders", "extraHeaders"],
  );

  // 4. Finalize on completion — recording gate lives in pushCapture
  chrome.webRequest.onCompleted.addListener(
    (details) => {
      const record = state.pendingRequests.get(details.requestId);
      if (!record) return;
      state.pendingRequests.delete(details.requestId);

      record["response_status"] ??= details.statusCode;
      pushCapture(record, "network");
    },
    { urls: ADTECH_URL_PATTERNS },
  );

  // 5. Clean up on error/cancellation
  chrome.webRequest.onErrorOccurred.addListener(
    (details) => {
      state.pendingRequests.delete(details.requestId);
    },
    { urls: ADTECH_URL_PATTERNS },
  );
};
