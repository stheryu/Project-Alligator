// Inpage/pageHook.inpage.js
(() => {
  if (window.__UC_HOOK__) return;
  window.__UC_HOOK__ = true;

  // --- SAFETY: Only activate on known commerce hosts ---
  const ALLOW_HOST =
    /(\.|^)(gap|gapfactory|oldnavy|bananarepublic|abercrombie|abercrombiekids|hollisterco|uniqlo|fastretailing|elgnisolqinu|brooklinen)\.com$/i;
  if (!ALLOW_HOST.test(location.hostname.toLowerCase())) return;

  // --- Endpoint signatures (brand-aware + conservative) --------------------
  // Shopify-style add (Brooklinen)
  const SHOPIFY_RE        = /\/cart\/add(?:\.(?:js|json))?\b/i;

  // SFCC/Demandware
  const SFCC_CTRL_RE      = /\/on\/demandware\.store\/.*\/(?:Cart-(?:Add|AddMultiple)Product|AddToCart|ProductList-AddProduct)\b/i;
  const SFCC_OCAPI_ADD_RE = /\/(?:s\/-\/)?dw\/shop\/v\d+(?:_\d+)?\/baskets\/[^/]+\/items\b/i;
  const SFCC_SCAPI_ADD_RE = /\/api\/checkout\/v\d+(?:\.\d+)?\/baskets\/[^/]+(?:\/shipments\/[^/]+)?\/(?:items|line-items)\b/i;

  // Hybris carts API
  const HYBRIS_ENTRIES_RE = /\/carts?\/[^/]+\/entries\b/i;

  // Gap family (Gap/Factory/Old Navy/BR)
  const GAP_HOST        = /(\.|^)(gap|gapfactory|oldnavy|bananarepublic)\.com$/i;
  const GAP_ADD_FORM    = /\/browse\/bag\.do\b/i;        // legacy form endpoint
  const GAP_GQL_RE      = /\/graphql\b/i;                // modern GQL endpoint
  const GAP_GQL_TOKENS  = /\b(addToBag|addBagItem|bagAdd|addToCart|addCartEntry|addItemToBag)\b/i;

  // Abercrombie / Hollister BFF
  const AF_HOST         = /(\.|^)(abercrombie|abercrombiekids|hollisterco)\.com$/i;
  const AF_BFF_RE       = /\/api\/bff\/(cart|bag|basket|checkout)\b/i;
  const AF_BODY_TOKENS  = /\b(addToCart|addToBag|addItem|addLineItem|cartAdd)\b/i;

  // GraphQL / BFF add intent tokens (generic)
  const ADD_INTENT_TOKENS =
    /\b(addToCart|addToBag|addBagItem|addItemToCart|addItem|addLineItem|cartAdd|cartLinesAdd|addCartEntry|createBasket)\b/i;

  // --- Body helpers ---------------------------------------------------------
  function bodyToString(body) {
    try {
      if (body == null) return "";
      if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
        return body.toString();
      }
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        const sp = new URLSearchParams();
        for (const [k, v] of body.entries()) {
          if (typeof v === "string") sp.append(k, v);
        }
        return sp.toString();
      }
      if (typeof body === "string") return body;
      if (typeof body === "object") return JSON.stringify(body);
    } catch {}
    return "";
  }

  function extractQtyFromBody(body) {
    try {
      if (!body) return 0;
      if (typeof body !== "string") body = bodyToString(body);
      if (!body) return 0;
      if (body.trim().startsWith("{") || body.trim().startsWith("[")) {
        const j = JSON.parse(body);
        const q = j?.quantity ?? j?.qty ?? (Array.isArray(j.items) && j.items[0]?.quantity) ?? j?.variables?.quantity ?? 0;
        return Number(q) || 0;
      }
      const sp = new URLSearchParams(body);
      return Number(sp.get("quantity") || sp.get("qty") || sp.get("quantityToAdd") || 0) || 0;
    } catch { return 0; }
  }

  function bodyHasAddIntent(body) {
    try {
      const s = bodyToString(body);
      return !!(s && ADD_INTENT_TOKENS.test(s));
    } catch {}
    return false;
  }

  // --- Core URL classifier --------------------------------------------------
  function isAddUrl(url, method = "GET", body = null) {
    const u = String(url || "");
    const m = String(method || "GET").toUpperCase();
    const h = location.hostname.toLowerCase();

    // Shopify (Brooklinen)
    if (SHOPIFY_RE.test(u)) return m === "POST";

    // SFCC: controller + OCAPI + SCAPI
    if (SFCC_CTRL_RE.test(u) || SFCC_OCAPI_ADD_RE.test(u) || SFCC_SCAPI_ADD_RE.test(u)) {
      return /^(POST|PUT|PATCH)$/.test(m);
    }

    // Hybris-style (require qty/add semantics)
    if (HYBRIS_ENTRIES_RE.test(u)) {
      return /^(POST|PUT|PATCH)$/.test(m) && (extractQtyFromBody(body) > 0 || bodyHasAddIntent(body));
    }

    // --- Gap family ---
    if (GAP_HOST.test(h)) {
      // 1) Legacy form add: /browse/bag.do?method=add
      if (GAP_ADD_FORM.test(u)) {
        if (!/^(POST|GET)$/i.test(m)) return false;
        const qs = u.split("?")[1] || "";
        const isAddParam = /(?:^|&)method=add(?:&|$)/i.test(qs);
        const q = extractQtyFromBody(body);
        if (isAddParam || q > 0) return true;
      }

      // 2) GraphQL adds: only when body clearly carries an add mutation or qty
      if (GAP_GQL_RE.test(u)) {
        const text = bodyToString(body);
        const q    = extractQtyFromBody(text);
        if (GAP_GQL_TOKENS.test(text) || q > 0) return true;
      }
    }

    // --- Abercrombie/Hollister ---
    if (AF_HOST.test(h) && AF_BFF_RE.test(u) && /^(POST|PUT|PATCH)$/.test(m)) {
      const text = bodyToString(body);
      const q    = extractQtyFromBody(text);
      return AF_BODY_TOKENS.test(text) || q > 0;
    }

    // Last-ditch heuristic: only if both /cart and an add-ish verb are in path
    if (m === "POST" && /\/cart\b/i.test(u) && /\b(add|insert)\b/i.test(u)) return true;

    return false;
  }

  // --- Post hit to the content script listener ------------------------------
  const postHit = (payload) => {
    try {
      // Keep legacy window.postMessage for the content script bridge
      window.postMessage(
        { __UC_ADD_HIT: true, source: "UnifiedCartPage", ...payload },
        "*"
      );
    } catch {}
    try {
      // Also notify background directly when available (non-breaking)
      chrome.runtime?.sendMessage?.({ action: "PAGE_ADD_EVENT", via: payload?.via || "inpage", url: payload?.url });
    } catch {}
  };

  // ---- fetch hook (non-invasive) ------------------------------------------
  try {
    const nativeFetch = window.fetch;
    if (typeof nativeFetch === "function") {
      window.fetch = function(input, init) {
        const url    = String(input && input.url ? input.url : input || "");
        const method = String((init && init.method) || "GET").toUpperCase();
        const body   = init && init.body;

        const p = nativeFetch.apply(this, arguments);
        if (isAddUrl(url, method, body)) {
          p.then(res => { if (res && res.ok) postHit({ via: "fetch", url, method, status: res.status }); })
           .catch(() => {});
        }
        return p;
      };
    }
  } catch {}

  // ---- XHR hook (non-invasive) --------------------------------------------
  try {
    const XHR = window.XMLHttpRequest;
    if (XHR && XHR.prototype) {
      const _open = XHR.prototype.open;
      const _send = XHR.prototype.send;

      XHR.prototype.open = function(method, url) {
        try {
          this.__uc_method = String(method || "GET").toUpperCase();
          this.__uc_url    = String(url || "");
          this.addEventListener("load", () => {
            try {
              if (this.status >= 200 && this.status < 400 &&
                  isAddUrl(this.__uc_url, this.__uc_method, this.__uc_body)) {
                postHit({ via: "xhr", url: this.__uc_url, method: this.__uc_method, status: this.status });
              }
            } catch {}
          });
        } catch {}
        return _open.apply(this, arguments);
      };
      XHR.prototype.send = function(body) {
        try { this.__uc_body = body; } catch {}
        return _send.apply(this, arguments);
      };
    }
  } catch {}

  // ---- Form / link fallbacks ----------------------------------------------
  document.addEventListener("submit", (e) => {
    try {
      const form   = e?.target;
      const action = (form && form.action) || location.href;
      const method = String((form && form.method) || "POST").toUpperCase();
      let body = null; try { body = new FormData(form); } catch {}
      if (isAddUrl(action, method, body)) postHit({ via: "submit", url: action, method });
    } catch {}
  }, true);

  document.addEventListener("click", (e) => {
    try {
      const a = e?.target?.closest?.("a[href]");
      if (a && isAddUrl(a.href, "GET", null)) postHit({ via: "link", url: a.href, method: "GET" });
    } catch {}
  }, true);

  try { console.debug("[Alligator] inpage hook active on:", location.hostname); } catch {}
})();