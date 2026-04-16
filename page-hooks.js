/**
 * Page-World Hooks (MAIN world)
 *
 * Runs at document_start in the page's JS context (not the isolated content-
 * script world). Only from MAIN world can we intercept page-visible globals
 * like document.cookie, Storage, fetch, navigator.sendBeacon, window.dataLayer,
 * window.gtag, and the Privacy Sandbox navigator.* APIs.
 *
 * Events are forwarded to the ISOLATED-world content.js via window.postMessage
 * (content.js then relays to the background service worker).
 */
(function () {
  "use strict";

  const TAG = "__trackingAuditEvent__";

  function emit(category, detail) {
    try {
      window.postMessage({ [TAG]: true, category, detail }, "*");
    } catch {}
  }

  function callerFrames() {
    try {
      const stack = new Error().stack || "";
      return stack.split("\n").slice(2, 5).join(" | ").trim();
    } catch { return ""; }
  }

  // ─── 1. document.cookie (read + write) ────────────────────────
  // Reads are how third-party SDKs harvest first-party cookies
  // (e.g. `_ga` → TikTok `external_id`). Dedupe by (top frame, cookie names)
  // for the page lifetime so a tight loop doesn't flood the capture.
  try {
    const desc =
      Object.getOwnPropertyDescriptor(Document.prototype, "cookie") ||
      Object.getOwnPropertyDescriptor(HTMLDocument.prototype, "cookie");
    if (desc && desc.set) {
      const readSeen = new Set();
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get() {
          const value = desc.get.call(this);
          try {
            // Names only — values may be sensitive.
            const names = String(value).split(";")
              .map((s) => s.split("=")[0].trim())
              .filter(Boolean)
              .sort();
            if (names.length) {
              const caller = callerFrames();
              // Dedupe by the first frame that ISN'T the hook itself. Using
              // the top frame would collapse every caller into one (they all
              // go through our `get()` wrapper).
              const realCaller = caller.split("|")
                .map((f) => f.trim())
                .find((f) => f && !f.includes("page-hooks.js")) || caller;
              const key = realCaller + "::" + names.join(",");
              if (!readSeen.has(key)) {
                readSeen.add(key);
                emit("COOKIE_READ", { names, caller });
              }
            }
          } catch {}
          return value;
        },
        set(value) {
          try {
            const parts = String(value).split(";");
            const nv = parts[0].trim();
            const name = nv.split("=")[0];
            const attrs = {};
            parts.slice(1).forEach((p) => {
              const [k, ...v] = p.trim().split("=");
              attrs[k.toLowerCase()] = v.join("=") || true;
            });
            emit("COOKIE_SET", {
              name,
              value_length: Math.max(0, nv.length - name.length - 1),
              domain: attrs.domain || "(current)",
              path: attrs.path || "/",
              expires: attrs.expires || attrs["max-age"] || "(session)",
              secure: !!attrs.secure,
              samesite: attrs.samesite || "(unset)",
              caller: callerFrames(),
            });
          } catch {}
          return desc.set.call(this, value);
        },
      });
    }
  } catch {}

  // ─── 2. localStorage / sessionStorage ──────────────────────────
  try {
    const origSet = Storage.prototype.setItem;
    const origGet = Storage.prototype.getItem;
    const origRm = Storage.prototype.removeItem;

    Storage.prototype.setItem = function (key, value) {
      try {
        const which = this === localStorage
          ? "local"
          : this === sessionStorage ? "session" : "other";
        if (which === "local") {
          emit("LOCALSTORAGE_SET", {
            key,
            value_preview: String(value).substring(0, 200),
            value_length: String(value).length,
            caller: callerFrames(),
          });
        } else if (which === "session") {
          emit("SESSIONSTORAGE_SET", {
            key,
            value_length: String(value).length,
            caller: callerFrames(),
          });
        }
      } catch {}
      return origSet.call(this, key, value);
    };

    Storage.prototype.getItem = function (key) {
      const result = origGet.call(this, key);
      try {
        if (this === localStorage && result !== null) {
          emit("LOCALSTORAGE_GET", { key });
        }
      } catch {}
      return result;
    };

    Storage.prototype.removeItem = function (key) {
      try {
        if (this === localStorage) emit("LOCALSTORAGE_REMOVE", { key });
      } catch {}
      return origRm.call(this, key);
    };
  } catch {}

  // ─── 3. navigator.sendBeacon ──────────────────────────────────
  try {
    const origBeacon = Navigator.prototype.sendBeacon;
    Navigator.prototype.sendBeacon = function (url, data) {
      try {
        const parsed = new URL(url, location.origin);
        emit("SEND_BEACON", {
          url: String(url).substring(0, 300),
          host: parsed.hostname,
          data_size: data
            ? typeof data === "string" ? data.length : data.size || 0
            : 0,
        });
      } catch {}
      return origBeacon.call(this, url, data);
    };
  } catch {}

  // ─── 4. fetch — Privacy Sandbox attributionReporting + general trace
  try {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      let url = "";
      try {
        if (typeof input === "string") url = input;
        else if (input instanceof Request) url = input.url;
        else if (input instanceof URL) url = input.toString();
      } catch {}
      try {
        if (init && init.attributionReporting) {
          emit("PRIVACY_SANDBOX_FETCH", {
            url: url.substring(0, 300),
            attributionReporting: init.attributionReporting,
          });
        }
      } catch {}
      return origFetch.apply(this, arguments);
    };
  } catch {}

  // ─── 5. dataLayer — pre-seed with instrumented push ───────────
  // GTM's inline snippet does: w[l] = w[l] || []; w[l].push({'gtm.start':...});
  // By pre-seeding BEFORE the snippet runs we capture the initial push.
  // Use a getter/setter so even a direct `window.dataLayer = [...]` assign
  // gets re-wrapped.
  try {
    let _dl;
    function instrument(arr) {
      const origPush = Array.prototype.push;
      Object.defineProperty(arr, "push", {
        value: function (...args) {
          for (const arg of args) {
            try {
              if (arg && typeof arg === "object") {
                emit("DATALAYER_PUSH", {
                  event: arg.event || arg["gtm.start"] ? "gtm.start" : (arg.event || "(no event)"),
                  keys: Object.keys(arg).join(", "),
                  preview: JSON.stringify(arg).substring(0, 300),
                });
              } else if (typeof arg === "function") {
                emit("DATALAYER_PUSH", { event: "(function)", keys: "", preview: "" });
              }
            } catch {}
          }
          return origPush.apply(this, args);
        },
        writable: true,
        configurable: true,
      });
      return arr;
    }

    if (Array.isArray(window.dataLayer)) {
      _dl = instrument(window.dataLayer);
    } else {
      _dl = instrument([]);
    }

    Object.defineProperty(window, "dataLayer", {
      get() { return _dl; },
      set(v) {
        const arr = Array.isArray(v) ? v : [];
        _dl = instrument(arr);
        for (const item of arr) {
          try {
            if (item && typeof item === "object") {
              emit("DATALAYER_PUSH", {
                event: item.event || "(initial)",
                keys: Object.keys(item).join(", "),
                preview: JSON.stringify(item).substring(0, 300),
              });
            }
          } catch {}
        }
      },
      configurable: true,
    });
  } catch {}

  // ─── 6. Privacy Sandbox — Topics / FLEDGE / runAdAuction ──────
  try {
    if (document.browsingTopics) {
      const orig = document.browsingTopics.bind(document);
      document.browsingTopics = async function (...args) {
        const result = await orig(...args);
        emit("PRIVACY_SANDBOX_TOPICS", { topics: result, caller: callerFrames() });
        return result;
      };
    }
  } catch {}
  try {
    if (navigator.joinAdInterestGroup) {
      const orig = navigator.joinAdInterestGroup.bind(navigator);
      navigator.joinAdInterestGroup = async function (group, duration) {
        emit("PRIVACY_SANDBOX_INTEREST_GROUP", {
          action: "join",
          name: group?.name, owner: group?.owner,
          biddingLogicUrl: group?.biddingLogicUrl,
          ads_count: group?.ads?.length || 0,
          duration,
        });
        return orig(group, duration);
      };
    }
  } catch {}
  try {
    if (navigator.leaveAdInterestGroup) {
      const orig = navigator.leaveAdInterestGroup.bind(navigator);
      navigator.leaveAdInterestGroup = async function (group) {
        emit("PRIVACY_SANDBOX_INTEREST_GROUP", {
          action: "leave", name: group?.name, owner: group?.owner,
        });
        return orig(group);
      };
    }
  } catch {}
  try {
    if (navigator.runAdAuction) {
      const orig = navigator.runAdAuction.bind(navigator);
      navigator.runAdAuction = async function (config) {
        emit("PRIVACY_SANDBOX_AD_AUCTION", {
          seller: config?.seller,
          interestGroupBuyers: config?.interestGroupBuyers,
          decisionLogicUrl: config?.decisionLogicUrl,
        });
        return orig(config);
      };
    }
  } catch {}

  // ─── 7. gtag consent updates ──────────────────────────────────
  try {
    function wrapGtag(fn) {
      return function () {
        const args = Array.from(arguments);
        try {
          if (args[0] === "consent") {
            emit("CONSENT_UPDATE", { action: args[1], params: args[2] });
          }
        } catch {}
        return fn.apply(this, args);
      };
    }
    if (typeof window.gtag === "function") {
      window.gtag = wrapGtag(window.gtag);
    } else {
      let _gtag;
      Object.defineProperty(window, "gtag", {
        get() { return _gtag; },
        set(fn) { _gtag = typeof fn === "function" ? wrapGtag(fn) : fn; },
        configurable: true,
      });
    }
  } catch {}

  // ─── 8. <script> src assignments — attribute loader to caller ─
  // MutationObserver in content.js sees scripts AFTER insertion with no
  // caller info. Patching the src setter here (MAIN world) captures the
  // stack at the moment page code loads a third-party SDK.
  try {
    const scriptSrcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, "src");
    if (scriptSrcDesc && scriptSrcDesc.set) {
      Object.defineProperty(HTMLScriptElement.prototype, "src", {
        get() { return scriptSrcDesc.get.call(this); },
        set(value) {
          try {
            if (value) {
              emit("SCRIPT_SRC_SET", {
                src: String(value).substring(0, 300),
                via: "property",
                caller: callerFrames(),
              });
            }
          } catch {}
          return scriptSrcDesc.set.call(this, value);
        },
        configurable: true,
      });
    }

    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      try {
        if (this.tagName === "SCRIPT" && String(name).toLowerCase() === "src" && value) {
          emit("SCRIPT_SRC_SET", {
            src: String(value).substring(0, 300),
            via: "setAttribute",
            caller: callerFrames(),
          });
        }
      } catch {}
      return origSetAttr.call(this, name, value);
    };
  } catch {}

  emit("PAGE_HOOKS_READY", { page: location.href });
})();
