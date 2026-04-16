/**
 * Background Service Worker — Network Request Interception
 *
 * Uses chrome.webRequest (MV3) to observe all requests to ad-tech domains.
 * Captures: URL, method, headers, POST body (raw bytes), response headers
 * (including Privacy Sandbox Attribution-Reporting headers), cookies, timing.
 *
 * POST body in MV3: onBeforeRequest gives requestBody with raw bytes,
 * which we base64-encode for storage and decode in the analyzer.
 */

const ADTECH_URL_PATTERNS = ["<all_urls>"];

// Well-known tracker cookie-name patterns (used when a cookie is set on the
// first-party domain by a tracker SDK — e.g. _ga/_fbp/_gcl).
const TRACKER_COOKIE_PATTERNS = [
  /^_ga/, /^_gid$/, /^_gat/, /^_gcl/,              // Google
  /^_fbp$/, /^_fbc$/, /^fr$/, /^datr$/,            // Meta
  /^_tt_/, /^_ttp$/,                               // TikTok
  /^_pin_/, /^_epik$/,                             // Pinterest
  /^_uetsid$/, /^_uetvid$/, /^MUID$/,              // Microsoft
  /^_li_/, /^li_/, /^bcookie$/, /^lidc$/,          // LinkedIn
  /^personalization_id$/, /^guest_id/, /^muc_ads$/,// Twitter/X
  /^IDE$/, /^test_cookie$/, /^DSID$/, /^FLC$/, /^NID$/, /^__gads$/, /^__gpi$/,
  /^_clck$/, /^_clsk$/, /^CLID$/,                  // Clarity
  /^amp_/, /^ajs_/, /^mp_/,                        // Amplitude / Segment / Mixpanel
  /^_hj/,                                          // Hotjar
  /^_scid/, /^_sctr$/,                             // Snap
  /^_rdt_/,                                        // Reddit
  /^_tq_/,                                         // Taboola
  /^_criteo/,                                      // Criteo
  /^OptanonConsent$/, /^OptanonAlertBoxClosed$/,   // OneTrust
  /^CookieConsent$/,                               // Cookiebot
  /^uc_/,                                          // Usercentrics
  /^euconsent-v2$/,                                // IAB TCF
];

function isTrackerCookie(name) {
  return TRACKER_COOKIE_PATTERNS.some((re) => re.test(name));
}

// ─── State ────────────────────────────────────────────────────────────────
let captures = [];
let isRecording = false;
let startTime = null;

// Diagnostic counters — help verify webRequest is actually firing.
// Reset on start_recording; exposed via get_state.
let diag = {
  networkCaptures: 0,       // total cross-origin requests captured
  cookieEvents: 0,
  contentEvents: 0,
  lastRequestAt: null,
};

// Lifetime counter — ticks on every webRequest callback regardless of
// isRecording. If this is 0 after browsing, listeners aren't firing at all
// (permission issue). If it's non-zero but diag.totalRequestsSeen is 0,
// something is wrong with our recording gate.
let lifetimeRequestEvents = 0;
let listenerRegistrationError = null;
let hasAllUrlsPermission = null;  // null = not checked yet

// Track unique hostnames hitting the webRequest listener (lifetime). If the
// user has restricted site access, this set will be small and tracker domains
// will be absent.
const seenHostnames = new Map();  // host → count
const SEEN_HOSTNAMES_MAX = 200;

console.log("[AUDIT BG] service worker startup at", new Date().toISOString());

// Verify <all_urls> is actually granted at runtime (not just declared).
try {
  chrome.permissions.contains({ origins: ["<all_urls>"] }, (granted) => {
    hasAllUrlsPermission = !!granted;
    console.log("[AUDIT BG] <all_urls> host permission granted:", granted);
  });
} catch (e) {
  console.error("[AUDIT BG] chrome.permissions.contains threw:", e);
  hasAllUrlsPermission = false;
}

// Pending request data (keyed by requestId) — used to merge
// onBeforeRequest body with onSendHeaders headers and onCompleted status
const pendingRequests = new Map();

// ─── Auto-restore state after service worker restart ──────────────────────
// MV3 service workers can be killed and restarted. Persist recording state.
chrome.storage.session?.get(["isRecording", "captures", "startTime"], (data) => {
  if (data?.isRecording) {
    isRecording = true;
    startTime = data.startTime;
    captures = data.captures || [];
    chrome.action.setBadgeText({ text: "REC" });
    chrome.action.setBadgeBackgroundColor({ color: "#cc0000" });
  }
});

// ─── Helpers ──────────────────────────────────────────────────────────────

// Approximate eTLD+1 from hostname (last two labels). Good enough for
// same-site comparison; doesn't handle multi-label TLDs like .co.uk.
function registrableDomain(hostname) {
  const parts = hostname.split(".");
  if (parts.length <= 2) return hostname;
  return parts.slice(-2).join(".");
}

// Brand label (first-part-before-TLD). Used so cross-TLD sibling domains
// like galaxus.ch ↔ static03.galaxus.com are treated as same-site.
const GENERIC_BRANDS = new Set([
  "www", "app", "api", "cdn", "static", "assets", "shop", "store",
  "blog", "news", "mail", "login", "auth", "admin", "portal", "dev",
  "co", "com", "org", "net",
]);
function brandLabel(hostname) {
  const parts = hostname.split(".");
  if (parts.length < 2) return null;
  const b = parts[parts.length - 2];
  return GENERIC_BRANDS.has(b) ? null : b;
}

function isSameSite(a, b) {
  if (!a || !b) return false;
  if (registrableDomain(a) === registrableDomain(b)) return true;
  // Fall back to brand-level match to cover multi-TLD brands
  // (galaxus.ch ↔ galaxus.com ↔ static03.galaxus.com).
  const bA = brandLabel(a);
  const bB = brandLabel(b);
  return bA !== null && bA === bB;
}

// Resource types that can never be a tracker request. Skip them at capture
// time so the export stays focused on tracking-capable traffic.
const SKIP_TYPES = new Set(["stylesheet", "font", "media"]);

function parseQueryParams(url) {
  try {
    const u = new URL(url);
    const params = {};
    for (const [k, v] of u.searchParams) {
      if (params[k]) {
        if (Array.isArray(params[k])) params[k].push(v);
        else params[k] = [params[k], v];
      } else {
        params[k] = v;
      }
    }
    return params;
  } catch { return {}; }
}

function uint8ToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function decodeRequestBody(requestBody) {
  if (!requestBody) return { body: null, bodyDecoded: null, bodyB64: null, bodySize: 0 };

  // FormData (multipart or url-encoded)
  if (requestBody.formData) {
    return {
      body: null,
      bodyDecoded: requestBody.formData,
      bodyB64: null,
      bodySize: JSON.stringify(requestBody.formData).length,
      bodyType: "formData",
    };
  }

  // Raw bytes
  if (requestBody.raw && requestBody.raw.length > 0) {
    const parts = [];
    let totalSize = 0;
    for (const part of requestBody.raw) {
      if (part.bytes) {
        const bytes = new Uint8Array(part.bytes);
        parts.push(bytes);
        totalSize += bytes.length;
      }
    }

    if (parts.length === 0) return { body: null, bodyDecoded: null, bodyB64: null, bodySize: 0 };

    // Merge parts
    const merged = new Uint8Array(totalSize);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.length;
    }

    const b64 = uint8ToBase64(merged);

    // Try to decode as JSON text
    let bodyDecoded = null;
    let bodyText = null;
    let isCompressed = false;

    // Check for gzip magic bytes (1f 8b)
    if (merged.length >= 2 && merged[0] === 0x1f && merged[1] === 0x8b) {
      isCompressed = true;
      // We'll decompress in the analyzer since DecompressionStream
      // isn't available in all service worker contexts
    }

    if (!isCompressed) {
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(merged);
        bodyText = text;
        try {
          bodyDecoded = JSON.parse(text);
        } catch {
          // Not JSON — check if URL-encoded
          if (text.includes("=") && !text.includes("{")) {
            try {
              const params = {};
              for (const pair of text.split("&")) {
                const [k, ...v] = pair.split("=");
                params[decodeURIComponent(k)] = decodeURIComponent(v.join("="));
              }
              bodyDecoded = params;
            } catch {}
          }
        }
      } catch {
        // Binary data — keep as b64
      }
    }

    return {
      body: bodyText,
      bodyDecoded,
      bodyB64: b64,
      bodySize: totalSize,
      bodyType: isCompressed ? "gzip" : (bodyDecoded ? "json" : (bodyText ? "text" : "binary")),
      isCompressed,
    };
  }

  return { body: null, bodyDecoded: null, bodyB64: null, bodySize: 0 };
}

// ─── webRequest listeners ─────────────────────────────────────────────────

// 1. Capture request body (POST data)
//    IMPORTANT: Listeners must be registered at top level in MV3 service workers
//    so they survive service worker restarts. We always listen but only store
//    when recording is active.
try {
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    lifetimeRequestEvents++;
    // NOTE: intentionally do NOT gate on isRecording here. In MV3, on SW
    // wake-up the listener can fire before the async storage restore has
    // reseated isRecording=true. We populate pendingRequests unconditionally
    // and decide whether to keep the capture at onCompleted.

    // Skip the top-level page navigation itself — it's not a tracker request.
    if (details.type === "main_frame") return;
    // Skip resource types that can never carry tracking signal.
    if (SKIP_TYPES.has(details.type)) return;
    // Skip requests originated by other extensions.
    if (details.url.startsWith("chrome-extension://")) return;

    let hostname;
    try { hostname = new URL(details.url).hostname; } catch { return; }
    if (seenHostnames.size < SEEN_HOSTNAMES_MAX || seenHostnames.has(hostname)) {
      seenHostnames.set(hostname, (seenHostnames.get(hostname) || 0) + 1);
    }

    // Capture cross-origin only: skip requests where the target shares a
    // registrable domain with the initiator (first-party traffic).
    let initiatorHost = null;
    if (details.initiator) {
      try { initiatorHost = new URL(details.initiator).hostname; } catch {}
    }
    if (initiatorHost && isSameSite(hostname, initiatorHost)) return;

    const bodyInfo = decodeRequestBody(details.requestBody);
    const params = parseQueryParams(details.url);

    pendingRequests.set(details.requestId, {
      timestamp: new Date().toISOString(),
      method: details.method,
      url: details.url,
      host: hostname,
      path: new URL(details.url).pathname,
      query_params: params,
      tabId: details.tabId,
      type: details.type,
      // Body
      body: bodyInfo.body,
      bodyDecoded: bodyInfo.bodyDecoded,
      bodyB64: bodyInfo.bodyB64,
      bodySize: bodyInfo.bodySize,
      bodyType: bodyInfo.bodyType,
      isCompressed: bodyInfo.isCompressed,
      // To be filled by later listeners
      request_headers: {},
      response_status: null,
      response_headers: {},
    });
  },
  { urls: ADTECH_URL_PATTERNS },
  ["requestBody"]
);

// 2. Capture request headers (including cookies)
chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    const pending = pendingRequests.get(details.requestId);
    if (!pending) return;

    const headers = {};
    for (const h of (details.requestHeaders || [])) {
      headers[h.name.toLowerCase()] = h.value;
    }
    pending.request_headers = headers;

    // Extract cookies
    if (headers.cookie) {
      pending.cookies_sent = headers.cookie.split(";").map(c => c.trim().split("=")[0]);
    }
  },
  { urls: ADTECH_URL_PATTERNS },
  ["requestHeaders", "extraHeaders"]
);

// 3. Capture response headers (Privacy Sandbox attribution headers + Set-Cookie)
//    Note: "extraHeaders" is required on Chromium to access sensitive headers
//    like Set-Cookie / Cookie.
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    const pending = pendingRequests.get(details.requestId);
    if (!pending) return;

    const headers = {};
    const setCookies = [];
    const privacySandbox = {};
    for (const h of (details.responseHeaders || [])) {
      const name = h.name.toLowerCase();
      if (name === "set-cookie") {
        // Multiple Set-Cookie headers can appear; collect all.
        setCookies.push(h.value);
      } else {
        headers[name] = h.value;
      }

      if (name === "attribution-reporting-register-trigger") {
        privacySandbox.register_trigger = h.value;
        try { privacySandbox.register_trigger_parsed = JSON.parse(h.value); } catch {}
      }
      if (name === "attribution-reporting-register-source") {
        privacySandbox.register_source = h.value;
        try { privacySandbox.register_source_parsed = JSON.parse(h.value); } catch {}
      }
    }

    pending.response_status = details.statusCode;
    pending.response_headers = headers;
    if (setCookies.length > 0) {
      pending.set_cookies = setCookies.map(parseSetCookieHeader);
    }
    if (Object.keys(privacySandbox).length > 0) {
      pending.privacy_sandbox = privacySandbox;
    }
  },
  { urls: ADTECH_URL_PATTERNS },
  ["responseHeaders", "extraHeaders"]
);

function parseSetCookieHeader(raw) {
  const parts = raw.split(";");
  const nv = parts[0] || "";
  const eq = nv.indexOf("=");
  const name = eq === -1 ? nv.trim() : nv.slice(0, eq).trim();
  const value = eq === -1 ? "" : nv.slice(eq + 1).trim();
  const attrs = {};
  for (const p of parts.slice(1)) {
    const [k, ...v] = p.trim().split("=");
    if (!k) continue;
    attrs[k.toLowerCase()] = v.length ? v.join("=") : true;
  }
  return {
    name,
    value_length: value.length,
    domain: attrs.domain || null,
    path: attrs.path || "/",
    expires: attrs.expires || attrs["max-age"] || "(session)",
    max_age: attrs["max-age"] || null,
    secure: !!attrs.secure,
    httponly: !!attrs.httponly,
    samesite: attrs.samesite || "(unset)",
    partitioned: !!attrs.partitioned,
  };
}

// 4. Finalize on completion
chrome.webRequest.onCompleted.addListener(
  (details) => {
    const record = pendingRequests.get(details.requestId);
    if (!record) return;
    pendingRequests.delete(details.requestId);

    // Gate is here (not earlier) so SW wake-up race doesn't drop events.
    if (!isRecording) return;
    diag.networkCaptures++;
    diag.lastRequestAt = new Date().toISOString();

    record.response_status = record.response_status || details.statusCode;

    captures.push(record);
    maybePersist();

    // Update badge
    chrome.action.setBadgeText({ text: String(captures.length) });
    chrome.action.setBadgeBackgroundColor({ color: "#ff6600" });

    // Notify popup if open
    chrome.runtime.sendMessage({
      type: "new_capture",
      record,
      total: captures.length,
    }).catch(() => {});
  },
  { urls: ADTECH_URL_PATTERNS }
);

// Clean up on errors/cancellations
chrome.webRequest.onErrorOccurred.addListener(
  (details) => { pendingRequests.delete(details.requestId); },
  { urls: ADTECH_URL_PATTERNS }
);
console.log("[AUDIT BG] webRequest listeners registered successfully");
} catch (e) {
  listenerRegistrationError = String(e);
  console.error("[AUDIT BG] webRequest listener registration FAILED:", e);
}

// ─── chrome.cookies.onChanged ─────────────────────────────────────────────
// Fires for every cookie change (both JS-set via document.cookie and HTTP-set
// via Set-Cookie). We filter to tracker-relevant cookies by domain or name.
if (chrome.cookies && chrome.cookies.onChanged) {
  chrome.cookies.onChanged.addListener((changeInfo) => {
    if (!isRecording) return;
    const c = changeInfo.cookie;
    if (!c) return;
    if (!isTrackerCookie(c.name)) return;

    diag.cookieEvents++;
    captures.push({
      category: "COOKIE_CHANGED",
      cause: changeInfo.cause,     // explicit, evicted, expired, expired_overwrite, overwrite
      removed: !!changeInfo.removed,
      name: c.name,
      domain: c.domain,
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: c.sameSite,
      session: !!c.session,
      expirationDate: c.expirationDate || null,
      value_length: (c.value || "").length,
      partitionKey: c.partitionKey || null,
      source: "cookies_api",
      timestamp: new Date().toISOString(),
    });

    chrome.action.setBadgeText({ text: String(captures.length) });
    chrome.runtime.sendMessage({
      type: "new_capture",
      record: captures[captures.length - 1],
      total: captures.length,
    }).catch(() => {});
  });
}

// ─── Message handling (popup ↔ background) ────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case "start_recording":
      isRecording = true;
      startTime = new Date().toISOString();
      captures = [];
      diag = {
        networkCaptures: 0,
        cookieEvents: 0,
        contentEvents: 0,
        lastRequestAt: null,
      };
      chrome.action.setBadgeText({ text: "REC" });
      chrome.action.setBadgeBackgroundColor({ color: "#cc0000" });
      persistState();
      sendResponse({ ok: true });
      break;

    case "stop_recording":
      isRecording = false;
      chrome.action.setBadgeText({ text: String(captures.length) });
      chrome.action.setBadgeBackgroundColor({ color: "#ff6600" });
      persistState();
      sendResponse({ ok: true });
      break;

    case "get_state":
      sendResponse({
        isRecording,
        startTime,
        captureCount: captures.length,
        diag,
        lifetimeRequestEvents,
        pendingRequestCount: pendingRequests.size,
        listenerRegistrationError,
        hasAllUrlsPermission,
        // top hostnames by request count — helps diagnose restricted site access
        topHosts: [...seenHostnames.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 20)
          .map(([host, n]) => ({ host, n })),
        uniqueHostCount: seenHostnames.size,
      });
      break;

    case "get_captures":
      sendResponse({ captures });
      break;

    case "get_stats":
      sendResponse({ stats: computeStats() });
      break;

    case "clear":
      captures = [];
      startTime = null;
      chrome.action.setBadgeText({ text: "" });
      sendResponse({ ok: true });
      break;

    // Content script forwards browser-side events
    case "content_event":
      if (!isRecording) break;
      diag.contentEvents++;
      captures.push({
        ...message.data,
        source: "content_script",
        timestamp: new Date().toISOString(),
      });
      chrome.action.setBadgeText({ text: String(captures.length) });
      sendResponse({ ok: true });
      break;

    default:
      sendResponse({ error: "unknown message type" });
  }
  return true; // async sendResponse
});

function persistState() {
  try {
    chrome.storage.session?.set({ isRecording, captures, startTime });
  } catch {}
}

// Persist captures periodically (every 20 new captures)
let lastPersistCount = 0;
function maybePersist() {
  if (captures.length - lastPersistCount >= 20) {
    lastPersistCount = captures.length;
    persistState();
  }
}

// Raw capture counts — grouped by host (network) or category (content).
// All semantic interpretation (partner labels, event names, PII flags)
// now lives in the analysis SQL, not here.
function computeStats() {
  const stats = {};
  for (const c of captures) {
    const key = c.host || c.category || "unknown";
    if (!stats[key]) stats[key] = { requests: 0, bytes: 0 };
    stats[key].requests++;
    stats[key].bytes += c.bodySize || 0;
  }
  return stats;
}
