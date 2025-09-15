// background.js — Unified Cart (MV3)
// v0.5.3  (adds Sezane/Mytheresa nudges, includes "fetch" type, robust sendResponse)

(() => {
  const VERSION = "0.5.3";

  // ---- logging -------------------------------------------------------------
  const DEBUG = true;
  const log      = DEBUG ? (...a) => console.log("[UnifiedCart]", ...a) : () => {};
  const logWarn  = DEBUG ? (...a) => console.warn("[UnifiedCart]", ...a) : () => {};
  const logError =        (...a) => console.error("[UnifiedCart]", ...a);

  // ---- state ---------------------------------------------------------------
  let CART = [];
  chrome.storage.sync.get({ cart: [] }, ({ cart }) => { CART = Array.isArray(cart) ? cart : []; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.cart) CART = Array.isArray(changes.cart.newValue) ? changes.cart.newValue : [];
  });

  let SHOPPING_MODE = true;
  chrome.storage.sync.get({ shoppingMode: true }, ({ shoppingMode }) => { SHOPPING_MODE = !!shoppingMode; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.shoppingMode) SHOPPING_MODE = !!changes.shoppingMode.newValue;
  });

  let ucEnabled = true;
  chrome.storage.sync.get({ uc_enabled: true }, ({ uc_enabled }) => { ucEnabled = !!uc_enabled; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.uc_enabled) ucEnabled = !!changes.uc_enabled.newValue;
  });

  const isOn = () => SHOPPING_MODE && ucEnabled;

  // ---- safe senders --------------------------------------------------------
  function safeRuntimeSendMessage(msg) {
    try { chrome.runtime.sendMessage(msg, () => void chrome.runtime?.lastError); } catch {}
  }
  function safeTabsSendMessage(tabId, msg, opts = {}) {
    try { chrome.tabs.sendMessage(tabId, msg, opts, () => void chrome.runtime?.lastError); } catch {}
  }

  // ---- brand & price helpers ----------------------------------------------
  const USD_HOSTS = /(\.|^)(jcrewfactory|jcrew|abercrombiekids|abercrombie|hollisterco|anf|uniqlo)\.com$/i;
  const CURRENCY_HINT = /[$€£¥₹]|usd|eur|gbp|cad|aud|chf|sek|nok|dkk|inr/i;

  function normalizePrice(raw, link) {
    let s = (raw == null ? "" : String(raw)).trim();
    if (!s) return "";
    if (CURRENCY_HINT.test(s)) return s;
    let symbol = "$";
    try {
      const host = new URL(String(link || "")).hostname;
      if (!USD_HOSTS.test(host)) symbol = "$";
    } catch {}
    return symbol + s.replace(/\s+/g, "");
  }

  const BRAND_CANON = {
    "jcrew": "J.Crew",
    "j.crew": "J.Crew",
    "jcrew factory": "J.Crew Factory",
    "jcrewfactory": "J.Crew Factory",
    "abercrombie": "Abercrombie",
    "abercrombie & fitch": "Abercrombie & Fitch",
    "abercrombiekids": "Abercrombie Kids",
    "abercrombie kids": "Abercrombie Kids",
    "hollister": "Hollister",
    "hollisterco": "Hollister",
    "uniqlo": "Uniqlo",
    "dwr": "Design Within Reach",
    "design within reach": "Design Within Reach"
  };

  function inferBrandFromLink(link) {
    try {
      const host = new URL(String(link || "")).hostname.toLowerCase();
      if (host.endsWith("jcrew.com")) return "J.Crew";
      if (host.endsWith("jcrewfactory.com")) return "J.Crew Factory";
      if (host.endsWith("abercrombie.com")) return "Abercrombie";
      if (host.endsWith("abercrombiekids.com")) return "Abercrombie Kids";
      if (host.endsWith("hollisterco.com")) return "Hollister";
      if (host.endsWith("anf.com")) return "Abercrombie";
      if (host.endsWith("uniqlo.com")) return "Uniqlo";
      if (host.endsWith("dwr.com")) return "Design Within Reach";
    } catch {}
    return "";
  }

  function canonBrand(raw, link) {
    const v = (raw == null ? "" : String(raw)).trim();
    if (!v) return inferBrandFromLink(link);
    const low = v.toLowerCase();
    if (BRAND_CANON[low]) return BRAND_CANON[low];
    return v.replace(/\b\w/g, c => c.toUpperCase());
  }

  // ---- item sanitization ---------------------------------------------------
  function isTrackingImage(url) {
    const u = (url == null ? "" : String(url)).toLowerCase();
    return !u || u.startsWith("data:") || u.endsWith(".svg") || /p13n\.gif|pixel|1x1|spacer|beacon/.test(u);
  }
  function looksLikeNoise(item) {
    const noTitle = !(item && (item.title || "").trim());
    const noLink = !(item && (item.link || "").trim());
    const noiseImg = isTrackingImage(item && item.img);
    return noTitle && (noLink || noiseImg);
  }
  function sanitizeItem(raw) {
    const link = (raw && raw.link) ? String(raw.link) : "";
    const item = {
      id: String((raw && (raw.id || link)) || ""),
      pid: String((raw && raw.pid) || ""),
      title: raw && raw.title || "",
      brand: canonBrand(raw && raw.brand, link),
      price: normalizePrice(raw && raw.price, link),
      img: String((raw && raw.img) || ""),
      link
    };
    if (!item.brand) item.brand = inferBrandFromLink(link);
    if (item.img && item.img.length > 2048 && item.img.startsWith("data:")) item.img = "";
    return item;
  }

  // ---- PDP guards ----------------------------------------------------------
  function isAmazonPDP(link) {
    try {
      const u = new URL(link);
      if (!/(\.|^)amazon\.com$/i.test(u.hostname)) return true;
      return /\/(dp|gp\/product)\/[A-Z0-9]{10}/i.test(u.pathname);
    } catch { return true; }
  }
  function isWalmartPDP(link) {
    try {
      const u = new URL(link);
      if (!/(\.|^)walmart\.com$/i.test(u.hostname)) return true;
      return /^\/ip\//i.test(u.pathname);
    } catch { return true; }
  }
  function isZaraPDP(link) {
    try {
      const u = new URL(link);
      if (!/(\.|^)zara\.(com|net)$/i.test(u.hostname)) return true;
      return /-p\d+(?:\.html|$)/i.test(u.pathname);
    } catch { return true; }
  }

  const PDP_RULES = [
    { host: /(\.|^)(abercrombie|abercrombiekids|hollisterco|anf)\.com$/i, test: (p) => /\/p(\/|$)/i.test(p) },
    { host: /(\.|^)(gap|oldnavy|bananarepublic)\.com$/i, test: (p) => /\/(browse\/)?product\.do\b/i.test(p) || /\/p\//i.test(p) },
    { host: /(\.|^)gapfactory\.com$/i, test: (p) => /\/(browse\/)?product\.do\b/i.test(p) || /\/p\//i.test(p) },
    { host: /(\.|^)jcrew(factory)?\.com$/i, test: (p) => /\/p\//i.test(p) }
  ];
  function isKnownHostPDP(link) {
    try {
      const u = new URL(String(link || ""));
      const rule = PDP_RULES.find(r => r.host.test(u.hostname));
      return rule ? !!rule.test(u.pathname) : true;
    } catch { return true; }
  }
  function passesPDPGuards(link) {
    const L = String(link || "").toLowerCase();
    if (!L) return true;
    if (L.includes(".amazon.com")) return isAmazonPDP(link);
    if (L.includes(".walmart.com")) return isWalmartPDP(link);
    if (L.includes(".zara.com") || L.includes(".zara.net")) return isZaraPDP(link);
    if (!isKnownHostPDP(link)) return false;
    return true;
  }
  function isLikelyProductUrl(link) {
    try {
      const u = new URL(String(link || ""));
      const p = u.pathname.toLowerCase();
      if (p.includes("/collections/") && !p.includes("/products/")) return false; // Shopify
      if (/(\.|^)theoutnet\.com$/i.test(u.hostname)) {
        if (/\/shop(\/|$)/.test(p) && !/\/product(\/|$)/.test(p)) return false;
      }
      return true;
    } catch { return true; }
  }

  const OFF_PDP_HOSTS = /(\.|^)(uniqlo|zara|mango|ebay|gilt|ruelala|brooklinen|mytheresa|dwr)\.(com|net)$/i;
  function isOffPdpAllowed(link) {
    try {
      return OFF_PDP_HOSTS.test(new URL(String(link || "")).hostname.toLowerCase());
    } catch { return false; }
  }

  // ---- throttles & nudges --------------------------------------------------
  const RECENT_WINDOW_MS = 1500;
  const recentKeyTime = new Map();
  const recentToastByTab = new Map();
  const recentNudgeByTab = new Map();
  const now = () => Date.now();

  function seenRecently(map, key, ms = RECENT_WINDOW_MS) {
    const t = now(); const last = map.get(key) || 0;
    if (t - last < ms) return true;
    map.set(key, t); return false;
  }
  function shouldNudge(tabId, ms = 1200) {
    const t = now(); const last = recentNudgeByTab.get(tabId) || 0;
    if (t - last < ms) return false;
    recentNudgeByTab.set(tabId, t); return true;
  }

  const PENDING_SFCC = new Map();
  function retryTabNudge(tabId, payload) {
    const delays = [0, 200, 600, 1500];
    for (const d of delays) {
      setTimeout(() => {
        safeTabsSendMessage(tabId, { action: "SFCC_NETWORK_NUDGE", data: payload }, { frameId: 0 });
      }, d);
    }
  }
  function setPendingNudge(tabId, data) {
    PENDING_SFCC.set(tabId, data);
    setTimeout(() => {
      const cur = PENDING_SFCC.get(tabId);
      if (cur && cur.ts === data.ts) PENDING_SFCC.delete(tabId);
    }, 7000);
  }
  function retryAddTriggered(tabId, url) {
    const delays = [0, 200, 600, 1500];
    for (const d of delays) {
      setTimeout(() => {
        safeTabsSendMessage(tabId, { action: "ADD_TRIGGERED", via: "webRequest", url }, { frameId: 0 });
      }, d);
    }
  }

  function decodeRequestBody(details) {
    try {
      const rb = details.requestBody;
      if (!rb) return "";
      if (rb.formData) {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(rb.formData)) {
          params.set(k, Array.isArray(v) ? v[0] : v);
        }
        return params.toString();
      }
      const raw = rb.raw && rb.raw[0] && rb.raw[0].bytes;
      if (raw) return new TextDecoder("utf-8").decode(raw);
    } catch {}
    return "";
  }
  async function loadCart() {
    return new Promise((resolve) => {
      try { chrome.storage.sync.get({ cart: [] }, ({ cart }) => resolve(Array.isArray(cart) ? cart : [])); }
      catch { resolve([]); }
    });
  }

  // ---- single onMessage listener ------------------------------------------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    try {
      if (msg && msg.type === "UC_SET_ENABLED") {
        ucEnabled = !!msg.enabled;
        try { sendResponse({ ok: true }); } catch {}
        return false;
      }

      if (msg && msg.action === "INJECT_INPAGE_HOOK") {
        const tabId = sender && sender.tab && sender.tab.id;
        if (!tabId) { try { sendResponse({ ok: false, error: "No sender.tab.id" }); } catch {}; return false; }

        const target = (sender && sender.frameId != null)
          ? { tabId, frameIds: [sender.frameId] }
          : { tabId, allFrames: false };

        try {
          chrome.scripting.executeScript(
            {
              target,
              world: "MAIN",
              files: ["Inpage/pageHook.inpage.js"],
              injectImmediately: true
            },
            () => {
              const err = chrome.runtime.lastError && chrome.runtime.lastError.message;
              if (err) logError("INJECT_INPAGE_HOOK failed:", err);
              else log("INJECT_INPAGE_HOOK ok ->", target);
              try { sendResponse({ ok: !err, error: err || null }); } catch {}
            }
          );
          return true; // async path; we will sendResponse in callback
        } catch (e) {
          logError("executeScript threw:", e);
          try { sendResponse({ ok: false, error: String(e) }); } catch {}
          return false;
        }
      }

      if (msg && msg.action === "SFCC_QUERY_PENDING") {
        const tabId = sender && sender.tab && sender.tab.id;
        const data = (typeof tabId === "number") ? PENDING_SFCC.get(tabId) : null;
        try { sendResponse({ ok: true, data: data || null }); } catch {}
        return false;
      }

      if (msg && msg.action === "PING") {
        try { sendResponse({ ok: true, version: VERSION }); } catch {}
        return false;
      }

      if (msg && msg.action === "PAGE_ADD_EVENT") {
        if (!isOn()) { try { sendResponse({ ok: true, ignored: true, reason: "disabled" }); } catch {}; return false; }
        const tabId = sender && sender.tab && sender.tab.id;
        if (typeof tabId === "number" && shouldNudge(tabId)) {
          safeTabsSendMessage(tabId, { action: "ADD_TRIGGERED", via: msg.via || "inpage", url: msg.url }, { frameId: 0 });
        }
        try { sendResponse({ ok: true }); } catch {}
        return false;
      }

      if (msg && msg.action === "ADD_ITEM" && msg.item) {
        (async () => {
          if (!isOn()) { try { sendResponse({ ok: true, ignored: true, reason: "disabled" }); } catch {}; return; }
          const current = await loadCart();
          const item = sanitizeItem(msg.item);
          if (looksLikeNoise(item)) { try { sendResponse({ ok: true, ignored: true, reason: "noise" }); } catch {}; return; }

          const offPdp = isOffPdpAllowed(item.link);
          if (!isLikelyProductUrl(item.link) && !offPdp && msg.source !== "sfcc") {
            try { sendResponse({ ok: true, ignored: true, reason: "non_pdp" }); } catch {}
            return;
          }
          if (!offPdp && !passesPDPGuards(item.link)) {
            try { sendResponse({ ok: true, ignored: true, reason: "guard" }); } catch {}
            return;
          }

          const keyId = String(item.id || "").toLowerCase();
          const keyLink = String(item.link || "").toLowerCase();
          const next = current.filter(it =>
            String(it.id || "").toLowerCase() !== keyId &&
            String(it.link || "").toLowerCase() !== keyLink
          );
          next.push(item);
          CART = next;

          safeRuntimeSendMessage({ action: "CART_UPDATED", items: next, added: item, count: next.length });

          const tabId = sender && sender.tab && sender.tab.id;
          if (typeof tabId === "number" && !seenRecently(recentToastByTab, tabId)) {
            safeTabsSendMessage(tabId, { action: "SHOW_TOAST", text: "Gotcha!", pos: "top-right" }, { frameId: 0 });
            try {
              chrome.action.setBadgeBackgroundColor({ color: "#058E3F" });
              chrome.action.setBadgeText({ text: "✓" });
              setTimeout(() => chrome.action.setBadgeText({ text: "" }), 1400);
            } catch {}
          }

          chrome.storage.sync.set({ cart: next }, () => {
            try { sendResponse({ ok: true, saved: true, count: next.length }); } catch {}
          });
        })();
        return true; // async; response sent later
      }

      // default fall-through
      try { sendResponse({ ok: true, ignored: true, reason: "unhandled" }); } catch {}
      return false;

    } catch (e) {
      logError("background onMessage error:", e);
      try { sendResponse({ ok: false, error: String(e) }); } catch {}
      return false;
    }
  });

  // ---- webRequest listeners ------------------------------------------------
  try {
    if (chrome.webRequest && chrome.webRequest.onBeforeRequest && chrome.webRequest.onBeforeRequest.addListener) {

      const TYPES = ["xmlhttprequest", "ping", "sub_frame", "main_frame", "other", "websocket"];

      // ---------- Mytheresa (strict CSP) -----------------------------------
      try {
        const RE_MYT_HOST       = /(\.|^)mytheresa\.com$/i;
        // cover: /cart/add, /shopping_bag/add, /bag/add, /basket/add, plus query-style actions
        const RE_MYT_ADD_URL    =
          /\/(?:cart|shopping[_-]?bag|bag|basket)\/(?:add|add-item|add_to_bag|addToShoppingBag|addToCart)\b/i;
        const RE_MYT_ACTION_QS  = /[?&](?:action|op|operationName)=(addToShoppingBag|addToCart)\b/i;
        const RE_MYT_GRAPHQL    = /\/graphql\b/i;
        const RE_MYT_GQL_TOKENS = /\b(addToShoppingBag|addToCart|addBagItem|cartAdd|addCartEntry|addItemToBag)\b/i;

        chrome.webRequest.onBeforeRequest.addListener(
          (d) => {
            try {
              if (!isOn()) return;

              const m = String(d.method || "").toUpperCase();
              if (!(m === "POST" || m === "PUT" || m === "PATCH" || m === "GET")) return;

              let host = "";
              try { host = new URL(d.url).hostname; } catch {}
              if (!RE_MYT_HOST.test(host)) return;

              const bodyStr = decodeRequestBody(d);
              const hit =
                RE_MYT_ADD_URL.test(d.url) ||
                RE_MYT_ACTION_QS.test(d.url) ||
                (RE_MYT_GRAPHQL.test(d.url) && RE_MYT_GQL_TOKENS.test(bodyStr));

              if (!hit) return;

              if (d.tabId >= 0 && shouldNudge(d.tabId)) {
                log("webRequest assist (Mytheresa) hit:", d.url);
                retryAddTriggered(d.tabId, d.url);
              }
            } catch {}
          },
          {
            urls: ["*://*.mytheresa.com/*"],
            types: ["xmlhttprequest", "ping", "sub_frame", "main_frame", "other"]
          },
          ["requestBody"]
        );
      } catch (e) { logError("Mytheresa listener error:", e); }

      // ---------- GAP family -------------------------------------------------
      try {
        const RE_GAP_HOST = /(\.|^)(gap|gapfactory|oldnavy|bananarepublic)\.com$/i;
        const RE_GAP_ADD_FORM = /\/browse\/bag\.do\b/i;
        const RE_GAP_GRAPHQL = /\/graphql\b/i;
        const RE_GAP_ADD_TOKENS = /\b(addToBag|addBagItem|bagAdd|addToCart|addCartEntry|addItemToBag)\b/i;

        chrome.webRequest.onBeforeRequest.addListener(
          (details) => {
            try {
              if (!isOn()) return;
              const method = String(details.method || "").toUpperCase();
              if (!(method === "POST" || method === "PUT" || method === "PATCH" || method === "GET")) return;

              let host = "";
              try { host = new URL(details.url).hostname; } catch {}
              if (!RE_GAP_HOST.test(host)) return;

              let hit = false;
              if (RE_GAP_ADD_FORM.test(details.url)) {
                const qs = details.url.split("?")[1] || "";
                if (/(^|&)method=add(&|$)/i.test(qs)) hit = true;
                if (!hit) {
                  const body = decodeRequestBody(details);
                  if (/\b(quantity|qty|quantityToAdd)=\d+/i.test(body)) hit = true;
                }
              }
              if (!hit && RE_GAP_GRAPHQL.test(details.url)) {
                const body = decodeRequestBody(details);
                if (RE_GAP_ADD_TOKENS.test(body) || /\b(quantity|qty)\s*:\s*\d+/i.test(body)) hit = true;
              }
              if (!hit) return;

              if (details.tabId >= 0 && shouldNudge(details.tabId)) {
                log("webRequest assist (GAP fam) hit:", details.url);
                retryAddTriggered(details.tabId, details.url);
              }
            } catch {}
          },
          {
            urls: [
              "*://*.gap.com/*",
              "*://*.gapfactory.com/*",
              "*://*.oldnavy.com/*",
              "*://*.bananarepublic.com/*"
            ],
            types: TYPES
          },
          ["requestBody"]
        );
      } catch (e) { logError("Gap listener error:", e); }

      // ---------- SFCC / A&F / J.Crew / DWR --------------------------------
      const RE_HOST_SFCC = /(\.|^)(jcrewfactory|jcrew|abercrombiekids|abercrombie|hollisterco|anf|dwr)\.com$/i;
      const SFCC_URL_RE  = /\/on\/demandware\.store\/.*\/(?:Cart-(?:Add|AddMultiple)Product|AddToCart|ProductList-AddProduct)\b/i;
      const OCAPI_ADD_RE = /\/(?:s\/-\/)?dw\/shop\/v\d+(?:_\d+)?\/baskets\/[^/]+\/items\b/i;
      const SCAPI_ADD_RE = /\/api\/checkout\/v\d+(?:\.\d+)?\/baskets\/[^/]+(?:\/shipments\/[^/]+)?\/(?:items|line-items)\b/i;

      const RE_AF_HOST    = /(\.|^)(abercrombie|abercrombiekids|hollisterco)\.com$/i;
      const RE_BFF_ADDURL = /\/api\/bff\/(cart|checkout|bag|basket|orders?|commerce)\b/i;

      const RE_JCREW_HOST    = /(\.|^)jcrew\.com$/i;
      const RE_JCREW_GRAPHQL = /\/checkout-api\/graphql\b/i;
      const RE_JCREW_HOT_ADD = /\/hotness\/api\/hotness\?[^#]*\btype=addtobag\b/i;

      function parseSfccRequestBody(details) {
        let pid = null, quantity = 1;
        try {
          const rb = details.requestBody;
          if (!rb) return { pid, quantity };
          if (rb.formData) {
            const fd = rb.formData;
            pid = (fd.pid && fd.pid[0]) || (fd.product_id && fd.product_id[0]) || (fd.productID && fd.productID[0]) || (fd.id && fd.id[0]) || (fd.masterPid && fd.masterPid[0]) || null;
            quantity = Number((fd.quantity && fd.quantity[0]) || (fd.qty && fd.qty[0]) || (fd.Qty && fd.Qty[0]) || 1);
            return { pid, quantity };
          }
          if (rb.raw && rb.raw.length) {
            const first = rb.raw.find(p => p && p.bytes);
            if (first && first.bytes) {
              const text = new TextDecoder("utf-8").decode(first.bytes);
              try {
                const json = JSON.parse(text);
                if (Array.isArray(json.items) && json.items.length) {
                  const it = json.items[0];
                  pid = it.product_id || it.pid || it.id || null;
                  quantity = Number(it.quantity || 1);
                  return { pid, quantity };
                }
                pid = json.pid || json.product_id || json.productID || json.id || json.masterPid || pid;
                quantity = Number(json.quantity || json.qty || quantity);
                return { pid, quantity };
              } catch {
                const kv = new URLSearchParams(text);
                pid = kv.get("pid") || kv.get("product_id") || kv.get("productID") || kv.get("id") || kv.get("masterPid") || pid;
                quantity = Number(kv.get("quantity") || kv.get("qty") || kv.get("Qty") || quantity);
                return { pid, quantity };
              }
            }
          }
        } catch {}
        return { pid, quantity };
      }

      chrome.webRequest.onBeforeRequest.addListener(
        (details) => {
          try {
            if (!isOn()) return;

            const method = String(details.method || "").toUpperCase();
            if (!(method === "POST" || method === "PUT" || method === "PATCH")) return;

            let host = "";
            try { host = new URL(details.url).hostname; } catch {}

            if (!RE_HOST_SFCC.test(host)) return;

            if (DEBUG) log("SFCC observe", method, host, details.url);

            let isAdd = SFCC_URL_RE.test(details.url) || OCAPI_ADD_RE.test(details.url) || SCAPI_ADD_RE.test(details.url);

            if (!isAdd && RE_AF_HOST.test(host) && RE_BFF_ADDURL.test(details.url)) {
              const bodyStr = decodeRequestBody(details);
              const looksLikeAdd =
                /\b(addToCart|addToBag|addItem|addLineItem|cartAdd|addCartEntry)\b/i.test(bodyStr) ||
                (/\b(product|productId|pid|sku|variant|id)\b/i.test(bodyStr) && /\b(qty|quantity)\b/i.test(bodyStr)) ||
                /[?&]page=mini\b/i.test(details.url);
              if (looksLikeAdd) isAdd = true;
            }

            if (!isAdd && RE_JCREW_HOST.test(host) && RE_JCREW_GRAPHQL.test(details.url)) {
              const bodyStr = decodeRequestBody(details);
              if (/\b(addToBag|addToCart|addItem|addLineItem|addCartEntry|createBasket)\b/i.test(bodyStr)) isAdd = true;
            }
            if (!isAdd && RE_JCREW_HOST.test(host) && RE_JCREW_HOT_ADD.test(details.url)) {
              isAdd = true;
            }
            if (!isAdd) return;

            const payload = { url: details.url, ts: Date.now(), ...parseSfccRequestBody(details) };
            if (details.tabId >= 0) {
              setPendingNudge(details.tabId, payload);
              retryTabNudge(details.tabId, payload);
              if (DEBUG) log("SFCC nudge queued", { tabId: details.tabId, payload });
            }
          } catch (e) {
            if (DEBUG) log("SFCC handler error", e);
          }
        },
        {
          urls: [
            "*://*.jcrew.com/*",
            "*://*.jcrewfactory.com/*",
            "*://*.abercrombie.com/*",
            "*://*.abercrombiekids.com/*",
            "*://*.hollisterco.com/*",
            "*://*.anf.com/*",
            "*://*.dwr.com/*"
          ],
          types: TYPES
        },
        ["requestBody"]
      );

      // ---------- eBay ------------------------------------------------------
      chrome.webRequest.onBeforeRequest.addListener(
        (details) => {
          try {
            if (!isOn()) return;
            const method = String(details.method || "").toUpperCase();
            if (!(method === "POST" || method === "PUT" || method === "PATCH")) return;

            const u = String(details.url || "");
            let host = ""; try { host = new URL(u).hostname; } catch {}

            if (/(\.|^)ebay\.com$/i.test(host)) {
              if (/\/(cart\/(add|ajax|addtocart)|AddToCart|shoppingcart|basket\/add)\b/i.test(u)) {
                if (details.tabId >= 0 && shouldNudge(details.tabId)) {
                  log("webRequest assist (eBay) hit:", u);
                  retryAddTriggered(details.tabId, u);
                }
              }
            }
          } catch {}
        },
        { urls: ["*://*.ebay.com/*"], types: TYPES },
        ["requestBody"]
      );

      // ---------- Zara ------------------------------------------------------
      const isZaraAddUrl = (url) =>
        /\/api\/commerce\/bag(\/items)?\b/i.test(url) ||
        /\/api\/commerce\/cart(\/items|\/add)?\b/i.test(url) ||
        /\/bag\/(add|add-item|addItem)\b/i.test(url) ||
        /\/carts?\/(?:current|[a-z0-9-]+)\/entries\b/i.test(url);
      const hasAddIntentBody = (bodyStr) =>
        /\b(addToCart|addBagItem|addItemToCart|addItem|cartAdd|addCartEntry)\b/i.test(bodyStr) ||
        (/\b(product|productCode|sku|variant|style|pid)\b/i.test(bodyStr) && /\b(qty|quantity)\b/i.test(bodyStr));

      chrome.webRequest.onBeforeRequest.addListener(
        (details) => {
          try {
            if (!isOn()) return;
            const method = String(details.method || "").toUpperCase();
            if (!(method === "POST" || method === "PUT" || method === "PATCH")) return;

            const u = String(details.url || "");
            let host = ""; try { host = new URL(u).hostname; } catch {}

            if (/(\.|^)zara\.(com|net)$/i.test(host)) {
              const bodyStr = decodeRequestBody(details);
              const hit = isZaraAddUrl(u) || hasAddIntentBody(bodyStr);
              if (hit) {
                const tabId = details.tabId;
                if (tabId >= 0) {
                  if (shouldNudge(tabId)) {
                    log("webRequest assist (Zara) hit:", u);
                    retryAddTriggered(tabId, u);
                  }
                } else {
                  log("webRequest assist (Zara) broadcast (tabId=-1):", u);
                  safeRuntimeSendMessage({ action: "ADD_TRIGGERED_BROADCAST", host: "zara", url: u });
                }
              }
            }
          } catch {}
        },
        { urls: ["*://*.zara.com/*", "*://*.zara.net/*"], types: TYPES },
        ["requestBody"]
      );

      // ---------- Mango -----------------------------------------------------
      chrome.webRequest.onBeforeRequest.addListener(
        (details) => {
          try {
            if (!isOn()) return;
            const method = String(details.method || "").toUpperCase();
            if (!(method === "POST" || method === "PUT" || method === "PATCH")) return;

            const u = String(details.url || "");
            let host = ""; try { host = new URL(u).hostname; } catch {}

            if (/(\.|^)mango\.com$/i.test(host) || /(\.|^)shop\.mango\.com$/i.test(host)) {
              const tabId = details.tabId;
              if (tabId < 0) {
                safeRuntimeSendMessage({ action: "ADD_TRIGGERED_BROADCAST", host: "mango", url: u });
                return;
              }
              if (shouldNudge(tabId) && (/graphql|api\/graphql|\/gateway/i.test(u) || /\/carts?\/(?:current|[a-z0-9-]+)\/entries\b/i.test(u))) {
                log("webRequest assist (Mango) hit:", u);
                retryAddTriggered(tabId, u);
              }
            }
          } catch {}
        },
        { urls: ["*://*.mango.com/*", "*://shop.mango.com/*"], types: TYPES },
        ["requestBody"]
      );

      // ---------- UNIQLO ----------------------------------------------------
      const RE_UNIQLO_HOST = /(\.|^)(uniqlo|fastretailing|elgnisolqinu)\.com$/i;
      const RE_UNIQLO_ADD_PATH =
        /\/(?:(?:api\/(?:commerce|internal|v\d+)\/[^/]+\/)?(?:cart(?:s)?|basket|bag|cart-?line(?:s)?|cartlines?))\/(?:add(?:-item|Item|ToCart)?|add-item|addItem|items?|lines?|line-items?|insert|insert-or-update|create|update)\b/i;
      const RE_UNIQLO_GRAPHQL = /\/graphql\b/i;
      const RE_UNIQLO_GQL_TOKENS = /\b(addToCart|addBagItem|addToBasket|addCartItem|addItemToCart|cartLinesAdd|cartAdd)\b/i;

      function nudgeUniqloTabsAny(tabIdMaybe) {
        const send = (id) =>
          chrome.tabs.sendMessage(
            id,
            { action: "ADD_TRIGGERED_BROADCAST", host: "uniqlo" },
            { frameId: 0 },
            () => void chrome.runtime?.lastError
          );
        if (typeof tabIdMaybe === "number" && tabIdMaybe >= 0) { send(tabIdMaybe); return; }
        try {
          chrome.tabs.query({ url: ["*://*.uniqlo.com/*", "*://*.fastretailing.com/*", "*://*.elgnisolqinu.com/*"] },
            (tabs) => (tabs || []).forEach(t => send(t.id)));
        } catch {}
      }

      chrome.webRequest.onBeforeRequest.addListener(
        (details) => {
          try {
            if (!isOn()) return;
            const m = String(details.method || "").toUpperCase();
            if (!(m === "POST" || m === "PUT" || m === "PATCH")) return;

            const url = String(details.url || "");
            let host = ""; try { host = new URL(url).hostname; } catch {}
            if (!RE_UNIQLO_HOST.test(host)) return;

            let isAdd = RE_UNIQLO_ADD_PATH.test(url);
            if (!isAdd && RE_UNIQLO_GRAPHQL.test(url)) {
              const bodyStr = decodeRequestBody(details);
              if (RE_UNIQLO_GQL_TOKENS.test(bodyStr)) isAdd = true;
            }
            if (!isAdd) return;

            log("webRequest assist (UNIQLO) hit:", url, "tabId:", details.tabId);
            nudgeUniqloTabsAny(details.tabId);
          } catch {}
        },
        {
          urls: [
            "*://*.uniqlo.com/*",
            "*://*.fastretailing.com/*",
            "*://*.elgnisolqinu.com/*"
          ],
          types: TYPES
        },
        ["requestBody"]
      );

      // ---------- Sezane (strict CSP) --------------------------------------
      const SEZANE_URLS = [
        "*://*.sezane.com/*/basket*",
        "*://*.sezane.com/*basket*",
        "*://*.sezane.com/*/cart/*",
        "*://*.sezane.com/*/add*"
      ];
      chrome.webRequest.onBeforeRequest.addListener(
        (d) => {
          try {
            if (!isOn()) return;
            if (d.tabId >= 0 && shouldNudge(d.tabId)) {
              log("webRequest assist (Sezane) hit:", d.url);
              retryAddTriggered(d.tabId, d.url);
            }
          } catch {}
        },
        { urls: SEZANE_URLS, types: TYPES },
        []
      );

      // ---------- Mytheresa (strict CSP) -----------------------------------
      const MYT_URLS = [
        "*://*.mytheresa.com/*/cart/add*",
        "*://*.mytheresa.com/*/shopping_bag/add*",
        "*://*.mytheresa.com/*/add*",
        "*://*.mytheresa.com/*/bag/*"
      ];
      chrome.webRequest.onBeforeRequest.addListener(
        (d) => {
          try {
            if (!isOn()) return;
            if (d.tabId >= 0 && shouldNudge(d.tabId)) {
              log("webRequest assist (Mytheresa) hit:", d.url);
              retryAddTriggered(d.tabId, d.url);
            }
          } catch {}
        },
        { urls: MYT_URLS, types: TYPES },
        []
      );

      log("webRequest assist active");
    }
  } catch (e) {
    logError("webRequest listener setup error:", e);
  }

  log("SW v" + VERSION + " ready");
})();