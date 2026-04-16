# TrackerAudit

A Chrome MV3 extension that records what trackers actually do on any page — network traffic, cookies, localStorage, DOM injections, Privacy Sandbox API calls — and ships the raw observations as newline-delimited JSON for downstream analysis.

No allow-lists to maintain. No opinionated categorization in the UI. Every cross-origin request and every page-world side-effect on the audited page is captured; known-tracker metadata (platform name, event, pixel ID, PII fields) is added as a hint, not as a filter.

## What it captures

**Network layer** — `chrome.webRequest`:

- Every cross-origin request (except `main_frame` navigation, stylesheets, fonts, media, and `chrome-extension://` traffic)
- URL, method, headers, cookies sent, POST body (including gzip-compressed payloads, base64-encoded)
- Response status, response headers, `Set-Cookie`, Privacy Sandbox `Attribution-Reporting-Register-Trigger` / `-Register-Source`
- Known-tracker metadata when the host matches our ~130-entry platform map (labelled `platform`, `event_name`, `pixel_id`, `pii_detected`)

**Cookies layer** — `chrome.cookies.onChanged`:

- Every cookie change (set, modified, removed, evicted, expired)
- Filtered to tracker-likely cookies (domain matches a known tracker, or name matches a well-known pattern: `_ga*`, `_fbp`, `_gcl*`, `_uetvid`, `MUID`, `_hj*`, `_clck`, `OptanonConsent`, etc.)

**Page layer** — MAIN-world content script at `document_start`:

- `document.cookie` writes (intercepts the setter on `Document.prototype`)
- `localStorage` / `sessionStorage` set/get/remove — key, value length, caller stack
- `navigator.sendBeacon(url, data)` — destination host, payload size
- `window.fetch` with `attributionReporting` option — Privacy Sandbox attribution
- `window.dataLayer.push` — pre-seeded so GTM's initial `gtm.start` push is captured
- `window.gtag("consent", ...)` — consent state updates
- `document.browsingTopics()` — Topics API calls
- `navigator.joinAdInterestGroup` / `leaveAdInterestGroup` / `runAdAuction` — Protected Audience (FLEDGE)

**DOM layer** — isolated-world content script:

- `<script>` and `<iframe>` injection via `MutationObserver`
- Brand-aware first-party filter: scripts served from same registrable-domain *or* same brand label (e.g. `galaxus.ch` ↔ `static03.galaxus.com`) are dropped so the log isn't flooded by Next.js bundles

## Installation

1. Open `chrome://extensions/`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select this directory
4. Pin the extension icon

After install, open **Details → Site access** and confirm **"On all sites"** is selected — `<all_urls>` host-permissions in MV3 are user-gated.

## Usage

1. Navigate to the page you want to audit
2. Click the extension icon → **Reload & Start**. This starts recording and triggers a cache-bypass reload so the capture begins from the first byte of the fresh page load (avoids DNS-prefetch/preconnect noise Chrome fires while you type the URL).
3. Browse the site normally
4. Reopen the popup → **Stop** → **Export**
5. A `tracker_capture_<timestamp>.jsonl` file is downloaded

The popup shows minimal live counters:

```
network (3rd-party)     72
  ↳ known tracker       18
cookies (chrome API)     9
page events (content)  241
```

Plus a diagnostic line with `lifetime-webReq` and `pending` counts so you can tell at a glance if `webRequest` is actually firing or if Site Access is misconfigured.

## Output format

Each line of the export is one JSON object. Three record shapes share the file:

**Network capture** (`source` absent, has `platform` and `url`):

```json
{
  "timestamp": "2026-04-17T09:44:36.505Z",
  "platform": "tiktok_sdk",
  "method": "POST",
  "url": "https://analytics.tiktok.com/api/v2/pixel",
  "host": "analytics.tiktok.com",
  "path": "/api/v2/pixel",
  "query_params": { },
  "body": "…",
  "bodyDecoded": { },
  "bodyB64": "…",
  "bodySize": 1234,
  "bodyType": "json|gzip|formData|text|binary",
  "request_headers": { },
  "cookies_sent": ["ttcsid", "_ga"],
  "response_status": 200,
  "response_headers": { },
  "set_cookies": [ { "name": "…", "domain": "…", "samesite": "…", … } ],
  "event_name": "PageView",
  "pixel_id": "CT9FMSBC77UATAJHF2N0",
  "pii_detected": ["body.signal_diagnostic_labels.hashed_email", "query.hme[sha256]"],
  "privacy_sandbox": { "register_trigger_parsed": { } }
}
```

For unclassified third-party requests, `platform` is `null` and `event_name` / `pixel_id` / platform-specific fields are absent — you get the raw wire data.

**Cookie change** (`source: "cookies_api"`):

```json
{
  "category": "COOKIE_CHANGED",
  "cause": "explicit",
  "removed": false,
  "name": "_fbp",
  "domain": ".galaxus.ch",
  "path": "/",
  "secure": true,
  "httpOnly": false,
  "sameSite": "lax",
  "expirationDate": 1808000000,
  "value_length": 32,
  "source": "cookies_api",
  "timestamp": "…"
}
```

**Page event** (`source: "content_script"`):

```json
{
  "category": "COOKIE_SET | LOCALSTORAGE_SET | SEND_BEACON | DATALAYER_PUSH | SCRIPT_INJECTED | IFRAME_INJECTED | PRIVACY_SANDBOX_FETCH | PRIVACY_SANDBOX_TOPICS | PRIVACY_SANDBOX_INTEREST_GROUP | PRIVACY_SANDBOX_AD_AUCTION | CONSENT_UPDATE",
  "page": "https://…",
  "source": "content_script",
  "timestamp": "…",
  // category-specific fields
}
```

## Decoding compressed payloads

Clarity session replays and some TikTok beacons ship as gzip. `bodyType` reports `gzip` and `bodyB64` carries the raw bytes:

```python
import base64, gzip, json
raw = base64.b64decode(record["bodyB64"])
payload = json.loads(gzip.decompress(raw))
```

## Architecture notes

**MAIN-world vs ISOLATED-world content scripts.** Content scripts registered in the normal (isolated) world share the DOM with the page but have separate JS prototypes — so overriding `Document.prototype.cookie` from there does nothing to the page's cookie writes. The hooks on `document.cookie`, `Storage`, `fetch`, `sendBeacon`, `gtag`, `dataLayer`, and the Privacy Sandbox navigator APIs run in MAIN world (`"world": "MAIN"` in manifest, Chrome 111+) and post events to the isolated-world bridge via `window.postMessage`, which forwards to the service worker.

**`dataLayer` pre-seed.** GTM's inline snippet runs synchronously (`w[l] = w[l] || []; w[l].push({'gtm.start':…})`). A polling patch misses that first push. Instead, we define `window.dataLayer` with a getter/setter before page scripts run, so any assignment or push is instrumented immediately.

**First-party detection.** Instead of raw eTLD+1 (which would classify `static03.galaxus.com` as third-party to `galaxus.ch`), we use brand-label matching: same last-label-before-TLD → same-site. Generic brands (`www`, `cdn`, `static`, `app`, etc.) are excluded to avoid false positives.

**Service-worker wake-up race.** `chrome.storage.session.get` (used to restore `isRecording` after an MV3 SW restart) is async. webRequest listeners can fire before the restore completes. We handle this by gating capture at `onCompleted` — which runs after the network round-trip, by which time state is restored — rather than at `onBeforeRequest`. A `lifetimeRequestEvents` counter (exposed via the popup) lets you confirm listeners are firing regardless of recording state.

**No response body access.** MV3 `webRequest` is observation-only — response bodies aren't available. We capture headers (status, cookies, Privacy Sandbox attribution registrations) but not the response body. For an audit focused on what *leaves* the browser, this is the right tradeoff.

## Files

```
manifest.json     MV3 manifest — host_permissions <all_urls>, two content scripts (MAIN + ISOLATED)
background.js     Service worker: webRequest + cookies.onChanged, known-tracker map, platform parsers, PII detection, diagnostics
page-hooks.js     MAIN-world content script — document.cookie, Storage, fetch, sendBeacon, dataLayer, gtag, Privacy Sandbox hooks
content.js        ISOLATED-world content script — postMessage bridge + DOM MutationObserver
popup.html        Minimal capture-control UI
popup.js          Start/stop/export/clear + live counters + diagnostic line
icons/            Extension icons (16/48/128)
```
