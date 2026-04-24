# TrackerAudit

Chrome MV3 extension that captures what trackers do on any page — network, cookies, localStorage, DOM injections, Privacy Sandbox APIs — as newline-delimited JSON for downstream analysis.

No allow-lists. No categorization in the UI. Every cross-origin request and every page-world side-effect is recorded raw; grouping and PII inspection are for whatever tool consumes the `.jsonl`.

## What it captures

**Network** (`chrome.webRequest`) — every cross-origin request except `main_frame`, stylesheets, fonts, media, `chrome-extension://`. URL, method, request/response headers, cookies sent, POST body (gzip bodies base64-encoded), `Set-Cookie`, Privacy Sandbox `Attribution-Reporting-Register-Trigger` / `-Source`.

**Cookies** (`chrome.cookies.onChanged`) — every set/modify/remove/evict/expire. No name filter.

**Page (MAIN-world, `document_start`)** — `document.cookie` writes; `localStorage` / `sessionStorage` set & remove with caller stacks; `fetch({attributionReporting})`; `dataLayer.push` (pre-seeded for GTM's inline `gtm.start`); `gtag("consent", …)`; `document.browsingTopics()`; `navigator.{join,leave}AdInterestGroup` / `runAdAuction`.

**DOM (isolated world)** — `<script>` and `<iframe>` injection via `MutationObserver`. Same-site scripts (eTLD+1 match with the page) are dropped.

## Install

1. `chrome://extensions/` → **Developer mode** → **Load unpacked** → select this directory
2. Pin the icon
3. **Details → Site access → "On all sites"** (MV3 gates `<all_urls>` behind user consent)

## Use

1. Click the icon → **Reload & Start** — recording begins and the active tab hard-reloads, so capture starts from the first byte (skips the DNS-prefetch/preconnect chatter Chrome fires while you type a URL).
2. Browse normally.
3. Reopen popup → **Stop** → **Export**. Downloads `tracker_capture_<timestamp>.jsonl`.

The popup shows live counters for network / cookies / page events, and surfaces a warning line only when something's actually wrong (site access missing, or `webRequest` hasn't fired yet).

## Output format

Each line is one JSON object. Three record shapes share the file.

**Network capture** (no `source`, has `url`):

```json
{
  "timestamp": "2026-04-17T09:44:36.505Z",
  "method": "POST",
  "url": "https://analytics.tiktok.com/api/v2/pixel",
  "host": "analytics.tiktok.com",
  "path": "/api/v2/pixel",
  "query_params": { },
  "body": "…",
  "bodyDecoded": { },
  "bodyB64": "…",
  "bodySize": 1234,
  "bodyType": "json|text|formUrlencoded|formData|gzip|binary",
  "request_headers": { },
  "cookies_sent": ["ttcsid", "_ga"],
  "response_status": 200,
  "response_headers": { },
  "set_cookies": [ { "name": "…", "domain": "…", "samesite": "…" } ],
  "privacy_sandbox": { "register_trigger_parsed": { } }
}
```

`bodyDecoded` is populated for `json` (via `JSON.parse`), `formUrlencoded` (via content-type header), and `formData` (Chrome-parsed). Other types leave it null; downstream parses from `body` / `bodyB64`.

**Cookie change** (`source: "cookies_api"`): `category: "COOKIE_CHANGED"`, `name`, `domain`, `path`, `secure`, `httpOnly`, `sameSite`, `expirationDate`, `value_length`, `partitionKey`, `cause`, `removed`.

**Page event** (`source: "content_script"`): `category` is one of `COOKIE_SET | LOCALSTORAGE_SET | LOCALSTORAGE_REMOVE | SESSIONSTORAGE_SET | DATALAYER_PUSH | SCRIPT_INJECTED | IFRAME_INJECTED | PRIVACY_SANDBOX_FETCH | PRIVACY_SANDBOX_TOPICS | PRIVACY_SANDBOX_INTEREST_GROUP | PRIVACY_SANDBOX_AD_AUCTION | CONSENT_UPDATE`. Plus `page` and category-specific fields.

## Decoding gzip bodies

```python
import base64, gzip, json
payload = json.loads(gzip.decompress(base64.b64decode(record["bodyB64"])))
```

## Architecture notes

- **MAIN vs ISOLATED content scripts.** Isolated-world scripts share the DOM but not JS prototypes, so `Document.prototype.cookie` overrides from there are invisible to page code. Page hooks run with `"world": "MAIN"` (Chrome 111+) and post events through the isolated-world bridge via `window.postMessage` → service worker.
- **`dataLayer` pre-seed.** GTM's inline snippet pushes synchronously before any polling patch could catch it. We define `window.dataLayer` with a getter/setter at `document_start` so every assignment and push is instrumented from the first byte.
- **First-party detection.** Plain eTLD+1 on the last two labels. `galaxus.ch` vs `static03.galaxus.com` will be recorded as third-party — downstream groups them by owner if needed. Simpler and lossless.
- **SW wake-up race.** `chrome.storage.session.get` is async; webRequest listeners can fire before the restore completes. The recording gate lives in `pushCapture` (called from `onCompleted`), so capture decisions happen after state is restored.
- **No response bodies.** MV3 `webRequest` is observation-only. We capture headers (status, cookies, Privacy Sandbox) but not response payloads. For auditing what *leaves* the browser, this is the right tradeoff.

## Files

```
src/background/   service worker (webRequest, cookies.onChanged, message handler)
src/main-world/   MAIN-world page hooks (cookies, Storage, fetch, dataLayer, gtag, Privacy Sandbox)
src/isolated-world/  ISOLATED-world bridge + MutationObserver
src/popup/        start/stop/export/clear UI
manifest.json     MV3 manifest (<all_urls>, two content scripts, MAIN + ISOLATED)
```
