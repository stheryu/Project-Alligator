// content-scripts/genericAddListener.js
(() => {
  if (window.top !== window) return;
  if (window.__UC_GENERIC_INJECTED__) return;
  window.__UC_GENERIC_INJECTED__ = true;

  const DEBUG = true;
  const log = (...a) => DEBUG && console.log("[UnifiedCart-Generic]", ...a);

  const HOST = location.hostname.toLowerCase();
  const IS_GILT = /(\.|^)(gilt|ruelala)\.com$/i.test(HOST);
  const IS_ZARA = /(\.|^)zara\.(com|net)$/i.test(HOST);
  const IS_NIKE = /(\.|^)nike\.com$/i.test(HOST);
  const IS_AMAZON = /\bamazon\./i.test(HOST);
  const IS_UNIQLO = /(\.|^)(uniqlo|elgnisolqinu|fastretailing)\.com$/i.test(HOST);
  const IS_MYTHERESA = /(\.|^)mytheresa\.com$/i.test(HOST);
  const IS_SEZANE = /(\.|^)sezane\.com$/i.test(HOST);
  const IS_WALMART = /(\.|^)walmart\.com$/i.test(HOST);
  const IS_TARGET  = /(\.|^)target\.com$/i.test(HOST);
  const IS_AF = /(\.|^)(abercrombie|abercrombiekids|hollisterco)\.com$/i.test(HOST);
  const IS_GAPF = /(\.|^)(gap|gapfactory|oldnavy|bananarepublic)\.com$/i.test(HOST);

  // additional noise guards
  const GIFTISH_RE = /\bgift\s*card|giftcard\b/i;
  const SHIPISH_RE = /\b(free\s*shipping|shipping|delivery|order|orders)\b/i;

  // unit price patterns/selectors (Target & similar)
  const UNITISH_RE = /\b(?:unit|per|each|ea|\/)\s*(?:ct|count|ea|each|oz|fl\s*oz|lb|lbs?|pound|g|kg|ml|l|liters?|litres?)\b/i;
  const UNIT_SEL = '[data-test*="unit-price"],[data-testid*="unit-price"],[class*="unit-price"],[id*="unit-price"]';

  // strict-CSP
  const STRICT_CSP_HOSTS = /(\.|^)(target\.com|sezane\.com|mytheresa\.com)$/i;

  // Require strict host-gated add detection (prevents size-chooser false positives)
  const STRICT_ADD_HOSTS = /(\.|^)(sezane\.com|mytheresa\.com)$/i;

  const DISABLE_QUICK_HOSTS =
    /(\.|^)(amazon|zara|mango|kith|theoutnet|gilt|ruelala|nike|uniqlo)\.(com|net)$/i;

  const ALLOW_OFF_PDP_HOSTS =
    /(?:^|\.)(?:dwr\.com|uniqlo\.com|zara\.(?:com|net)|(?:shop\.)?mango\.com|ebay\.com|gilt\.com|ruelala\.com|brooklinen\.com|mytheresa\.com|gap\.com|gapfactory\.com|oldnavy\.com|bananarepublic\.com|sezane\.com)$/i;

  const STRICT_NUDGE_HOSTS = /(\.|^)(abercrombie|abercrombiekids|hollisterco|anf|gap|gapfactory|oldnavy|bananarepublic)\.com$/i;

  // ---------- state ----------
  const STATE = (window.__UC_GENERIC_STATE ||= { wired: false, listeners: [], modeEnabled: true });
  const __listeners = STATE.listeners;
  const __UC_MODE = {
    get enabled() { return STATE.modeEnabled; },
    set enabled(v) { STATE.modeEnabled = !!v; }
  };

  function on(t, type, h, opts) { t.addEventListener(type, h, opts); __listeners.push([t, type, h, opts]); }
  function offAll() { for (const [t, ty, h, o] of __listeners) t.removeEventListener(ty, h, o); __listeners.length = 0; }

  // ---------- helpers ----------
  const $  = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => Array.from(root.querySelectorAll(s));
  const txt  = (s) => ($(s)?.textContent || "").trim();
  const attr = (s, n) => $(s)?.getAttribute(n) || "";
  const first= (a) => Array.isArray(a) ? a[0] : a;

  const TOKEN_RE = /(?:[$€£¥₹]\s?\d[\d.,]*|\b(?:USD|CAD|EUR|GBP|JPY|INR)\b\s?\d[\d.,]*|\d[\d.,]*\s?\b(?:USD|CAD|EUR|GBP|JPY|INR)\b)/i;
  const token = (s) => (String(s).match(TOKEN_RE) || [""])[0];

  const absUrl = (u) => { try { return new URL(u, location.href).toString(); } catch { return u || ""; } };

  const TRACKER_URL_RE = /(appsflyer|doubleclick|googlesyndication|google-analytics|criteo|adnxs|taboola|outbrain|facebook\.com\/tr|bat\.bing|pixel\.)/i;
  const looksLikePixel = (u = "") => {
    const x = String(u).toLowerCase();
    return !x || x.startsWith("data:") || x.endsWith(".svg") ||
           /(?:pixel|1x1|spacer|beacon)/.test(x) || TRACKER_URL_RE.test(x);
  };

  const pickBestFromSrcset = (ss) => {
    if (!ss) return "";
    try {
      return ss.split(",")
        .map(s => s.trim())
        .map(p => {
          const [url, w] = p.split(/\s+/);
          const width = parseInt((w || "").replace(/\D/g, ""), 10) || 0;
          return { url: absUrl(url), width };
        })
        .sort((a, b) => b.width - a.width)[0]?.url || "";
    } catch { return ""; }
  };
  const centsToCurrency = (cents, cur = "USD") => {
    const n = Number(cents);
    return Number.isFinite(n) ? `${cur === "USD" ? "$" : cur} ${(n / 100).toFixed(2)}` : "";
  };

  // ---- text filters (price noise) ----
  const CUR_NUM_RE = /([$€£¥₹])\s*([0-9][\d.,]*)|(?:\b(USD|CAD|EUR|GBP|JPY|INR)\b)\s*([0-9][\d.,]*)|([0-9][\d.,]*)\s*\b(USD|CAD|EUR|GBP|JPY|INR)\b/i;
  const BNPL_RE = /(afterpay|klarna|affirm|sezzle|quadpay|zip\s*pay|shop\s*pay|paypal\s*pay|interest[-\s]?free|installments?|installment|per\s*(month|mo\.?|payment|installment)|\b\d+\s*(x|payments?)\s*of|\bpay\s+in\s+\d+)/i;
  const FINANCEISH_RE = /(as\s*low\s*as|from\s*\$?\d+(?:\.\d{2})?\s*(?:\/|per)\s*(?:mo|month)|apr|financ(?:e|ing))/i;
  const MEMBERSHIP_RE = /(rue\s*now|rue\s*unlimited|gilt\s*unlimited|unlimited\s*shipping|shipping\s*pass|membership|subscribe|trial|free\s*shipping)/i;
  const LISTISH_RE = /\b(list|msrp|compare|original|was|before|strikethrough|tachado|prix\s*barré|precio\s*tachado)\b/i;
  const SAVEISH_RE = /\b(save|you\s*save|-\s*\d+%|%+\s*off|discount)\b/i;
  const CURRENTISH_RE = /\b(now|our\s*price|current|sale|today|your\s*price|price\s*(?:now|today))\b/i;
  const PROMOISH_RE = /(pre[-\s]?sale|with\s*code|extra\s*\d+%|promo\s*price|after\s+promo|member\s*price|passport\s*price|as\s*low\s*as|starting\s*at)/i;
  const BUNDLE_RE = /\b(\d+\s*(?:for|x)\s*\$?\d)|\bbuy\s*\d+\s*get\b|\bBOGO\b/i;

  const nodeTextBag = (el) => {
    let cur = el, out = "";
    for (let i = 0; i < 3 && cur; i++) {
      out += " " + (cur.textContent || "") + " " + (cur.className || "") + " " + (cur.id || "");
      cur = cur.parentElement;
    }
    return out.toLowerCase();
  };

  const isBnplNode       = (el) => BNPL_RE.test(nodeTextBag(el)) || FINANCEISH_RE.test(nodeTextBag(el));
  const isMembershipNode = (el) => MEMBERSHIP_RE.test(nodeTextBag(el));
  const isListishNode    = (el) => LISTISH_RE.test(nodeTextBag(el)) || SAVEISH_RE.test(nodeTextBag(el));
  const isCurrentishNode = (el) => CURRENTISH_RE.test(nodeTextBag(el));
  const isBundleNode     = (el) => BUNDLE_RE.test(nodeTextBag(el));
  const isPromoishNode   = (el) => PROMOISH_RE.test(nodeTextBag(el));

  // ---- unit/“per” helpers (hoisted; used inside picker) --------------------
  const aroundHasSlashUnit = (fullText, tok) => {
    const text = String(fullText || "");
    const idx = text.indexOf(tok);
    if (idx < 0) return false;
    const after  = text.slice(idx + tok.length, idx + tok.length + 10).toLowerCase();
    const before = text.slice(Math.max(0, idx - 10), idx).toLowerCase();
    const UNIT_AFTER  = /^(\s*\/\s*)(ct|ea|each|oz|fl\s*oz|lb|g|kg|ml|l)\b/;
    const UNIT_BEFORE = /(ct|ea|each|oz|fl\s*oz|lb|g|kg|ml|l)(\s*\/\s*)$/;
    return UNIT_AFTER.test(after) || UNIT_BEFORE.test(before);
  };

  // --- conversion helpers ---
  function priceToCents(text) {
    const m = String(text || "").match(CUR_NUM_RE);
    if (!m) return null;
    const raw = m[2] || m[4] || m[5];
    const num = String(raw).replace(/[^\d.,]/g, "").replace(/[.,](?=\d{3}\b)/g, "").replace(",", ".");
    const f = parseFloat(num);
    return Number.isFinite(f) ? Math.round(f * 100) : null;
  }
  const isValidNonZeroPrice = (p) => {
    if (!p) return false;
    if (/free/i.test(p)) return true;
    const c = priceToCents(p);
    return c != null && c > 0;
  };
  const cleanPrice = (p) => String(p || "").replace(/[.,]\s*$/, "").trim();

  // --- unit price heuristics ---
  function isUnitPriceNode(el) {
    if (!el) return false;
    const bag = nodeTextBag(el);
    if (UNITISH_RE.test(bag)) return true;
    if (el.matches?.(UNIT_SEL)) return true;
    const sib = el.nextElementSibling || el.previousElementSibling;
    return !!(sib && (sib.matches?.(UNIT_SEL) || UNITISH_RE.test(nodeTextBag(sib))));
  }
  function hasUnitishContext(el) {
    try {
      if (!el || el.nodeType !== 1) return false;
      const hit = (n) => {
        if (!n) return false;
        if (n.matches?.(UNIT_SEL)) return true;
        const bag = nodeTextBag(n);
        return (
          UNITISH_RE.test(bag) ||
          /\bper\s*(ct|count|ea|each|ounce|oz|fl\s*oz|lb|pounds?|g|grams?|kg|ml|l|lit(er|re)s?)\b/i.test(bag) ||
          /\/\s*(ct|count|ea|each|oz|fl\s*oz|lb|g|kg|ml|l)\b/i.test(bag)
        );
      };
      if (hit(el)) return true;
      if (hit(el.previousElementSibling) || hit(el.nextElementSibling)) return true;
      const p = el.parentElement;
      if (hit(p)) return true;
      if (hit(p?.previousElementSibling) || hit(p?.nextElementSibling)) return true;
      const wrapUnit = el.closest?.('[data-test*="unit"],[data-testid*="unit"],[class*="unit"],[id*="unit"]');
      if (wrapUnit) return true;
      const cluster = el.closest?.('[data-test*="price"],[data-testid*="price"],[class*="price"],[id*="price"]');
      if (cluster) {
        const bag = nodeTextBag(cluster);
        if (hit(cluster)) return true;
        if (/\bunit\b/i.test(bag)) return true;
      }
    } catch {}
    return false;
  }

  // --- price token picker (unit-price & sub-$1 defenses) ---
  function pickBestPriceTokenFrom(
    nodes,
    { preferMin = true, minCents = 80, allowListish = false, dropSubDollarIfAlternative = false } = {}
  ) {
    const pairs = []; // [tok, cents, el, isUnitish]

    const toCents = (s) => {
      const m = String(s).match(CUR_NUM_RE);
      if (!m) return null;
      const raw = m[2] || m[4] || m[5];
      const num = String(raw).replace(/[^\d.,]/g, "").replace(/[.,](?=\d{3}\b)/g, "").replace(",", ".");
      const f = parseFloat(num);
      return Number.isFinite(f) ? Math.round(f * 100) : null;
    };

    const badContextNearToken = (fullText, tok) => {
      const text = String(fullText || "").toLowerCase();
      const normTok = String(tok || "").toLowerCase().replace(/\$/g, "").trim();
      if (!normTok) return false;
      const idx = text.indexOf(normTok);
      if (idx < 0) return false;
      const around = text.slice(Math.max(0, idx - 48), Math.min(text.length, idx + normTok.length + 48));
      return (
        SAVEISH_RE.test(around) || LISTISH_RE.test(around) ||
        BNPL_RE.test(around)  || FINANCEISH_RE.test(around) ||
        GIFTISH_RE.test(around)|| SHIPISH_RE.test(around)   ||
        UNITISH_RE.test(around) || /\/\s*(ct|ea|each|oz|fl\s*oz|lb|g|kg|ml|l)\b/i.test(around)
      );
    };

    for (const el of nodes || []) {
      if (!el) continue;

      const bag = (el.textContent || "") + " " + (el.className || "") + " " + (el.id || "");
      if (/\b(afterpay|klarna|affirm|sezzle|quadpay|zip\s*pay|shop\s*pay|installments?)\b/i.test(bag)) continue;
      if (!allowListish && /\b(list|msrp|compare|original|was|before|tachado|prix\s*barré|save|discount|%+\s*off)\b/i.test(bag)) continue;
      if (FINANCEISH_RE.test(bag)) continue;

      const pushTok = (tok) => {
        if (!tok) return;
        const unitish = badContextNearToken(el.textContent || "", tok) || hasUnitishContext(el) || aroundHasSlashUnit(el.textContent || "", tok);
        if (unitish) return; // drop just this token; keep scanning the node for a non-unit token
        const c = toCents(tok);
        if (c && c >= minCents) pairs.push([String(tok).replace(/[.,]\s*$/, "").trim(), c, el, /*isUnitish*/ false]);
      };

      // from text/content
      pushTok(token(el.textContent || "") || token(el.getAttribute?.("content") || ""));
      // attributes (aria-label etc.)
      for (const a of Array.from(el.attributes || [])) pushTok(token(a.value || ""));
      // multiple tokens in text
      const multi = (el.textContent || "").match(new RegExp(TOKEN_RE, "gi")) || [];
      for (const m of multi) pushTok(m);
    }

    // If we dropped every token from unit-ish contexts, retry allowing unit tokens
    if (!pairs.length) {
      for (const el of nodes || []) {
        if (!el) continue;
        const tryTok = (tok) => {
          if (!tok) return;
          const c = priceToCents(tok);
          if (c && c >= minCents) pairs.push([String(tok).replace(/[.,]\s*$/, "").trim(), c, el, /*isUnitish*/ true]);
        };
        tryTok(token(el.textContent || "") || token(el.getAttribute?.("content") || ""));
        for (const a of Array.from(el.attributes || [])) tryTok(token(a.value || ""));
        const multi = (el.textContent || "").match(new RegExp(TOKEN_RE, "gi")) || [];
        for (const m of multi) tryTok(m);
      }
    }

    if (!pairs.length) return "";

    // Drop sub-$1 tokens if any $1+ alternatives exist
    if (dropSubDollarIfAlternative) {
      const hasDollarPlus = pairs.some(([, cents]) => cents >= 100);
      if (hasDollarPlus) {
        const filtered = pairs.filter(([, cents]) => cents >= 100);
        if (filtered.length) pairs.splice(0, pairs.length, ...filtered);
      }
    }

    // Prefer non-unitish tokens if both exist
    const nonUnit = pairs.filter((p) => !p[3]);
    const pool = nonUnit.length ? nonUnit : pairs;

    // Prefer “current/now/sale” pool
    const CURRENTISH = /\b(now|current|sale|today|your\s*price|price\s*(?:now|today))\b/i;
    const LISTISH    = /\b(list|msrp|compare|original|was|before|tachado|prix\s*barré|save|discount|%+\s*off)\b/i;
    const currentish = pool.filter(([, , el]) =>
      CURRENTISH.test(((el.textContent || "") + " " + (el.className || "") + " " + (el.id || "")).toLowerCase()) &&
      !LISTISH.test((el.textContent || "").toLowerCase())
    );

    const src = currentish.length ? currentish : pool;
    src.sort((a, b) => (preferMin ? a[1] - b[1] : b[1] - a[1]));
    return src[0][0];
  }

  // ---------- Amazon guard ----------
  const AMZ_ADD_SELECTORS = [
    "#add-to-cart-button","#add-to-cart-button-ubb",
    'input[name="submit.add-to-cart"]','form[action*="handle-buy-box"] [type="submit"]',
    "[data-action='add-to-cart']","[aria-labelledby*='add-to-cart-button']"
  ].join(",");
  let amzLastAddClickTs = 0;
  document.addEventListener("click", (e) => {
    try {
      if (!IS_AMAZON) return;
      const btn = e.target?.closest?.(AMZ_ADD_SELECTORS);
      if (btn) amzLastAddClickTs = Date.now();
    } catch {}
  }, true);
  const amzClickedRecently = (ms = 6000) => IS_AMAZON && (Date.now() - amzLastAddClickTs) < ms;

  let lastAddClickTs = 0;
  const clickedRecently = (ms = 5000) => (Date.now() - lastAddClickTs) < ms;

  // ---------- JSON & microdata ----------
  function findProductNode(node) {
    try {
      if (!node || typeof node !== "object") return null;
      const t = node["@type"];
      const isProduct = Array.isArray(t)
        ? t.map(String).map(s => s.toLowerCase()).includes("product")
        : String(t || "").toLowerCase() === "product";
      if (isProduct) return node;
      if (Array.isArray(node)) {
        for (const x of node) { const hit = findProductNode(x); if (hit) return hit; }
      } else {
        if (node["@graph"]) { const hit = findProductNode(node["@graph"]); if (hit) return hit; }
        for (const k of Object.keys(node)) { const hit = findProductNode(node[k]); if (hit) return hit; }
      }
    } catch {}
    return null;
  }
  function parseLD() {
    for (const s of $$('script[type*="ld+json"]')) {
      try {
        const json = JSON.parse((s.textContent || "").trim());
        const prod = findProductNode(json);
        if (prod) return prod;
      } catch {}
    }
    return null;
  }
  function parseShopifyProductJSON() {
    const candidates = [
      ...$$('script[type="application/json"][id^="ProductJson-"]'),
      ...$$('script[type="application/json"][data-product-json]')
    ];
    for (const s of candidates) {
      try {
        const json = JSON.parse((s.textContent || "").trim());
        if (json && (json.variants || json.images || json.title)) return json;
      } catch {}
    }
    const next = document.getElementById('__NEXT_DATA__');
    if (next) {
      try {
        const json = JSON.parse(next.textContent || "");
        const deepFind = (obj) => {
          if (!obj || typeof obj !== "object") return null;
          if (obj.variants && obj.images && obj.title) return obj;
          for (const k of Object.keys(obj)) { const r = deepFind(obj[k]); if (r) return r; }
          return null;
        };
        return deepFind(json);
      } catch {}
    }
    return null;
  }
  const microName = () => txt('[itemprop="name"]') || "";
  function microPrice() {
    const el = document.querySelector('[itemprop="price"]');
    if (!el) return "";
    const c = el.getAttribute("content");
    if (c) {
      const n = Number(c);
      if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
    }
    const tok = token(el.textContent || "");
    return isValidNonZeroPrice(tok) ? cleanPrice(tok) : "";
  }
  function microImage() {
    const el = document.querySelector('[itemprop="image"]');
    const u = el?.getAttribute?.("content") || el?.getAttribute?.("src") || "";
    return u ? absUrl(u) : "";
  }

  // ---------- PDP heuristic ----------
  function looksLikePDP() {
    const ld = parseLD(); if (ld) return true;
    const sj = parseShopifyProductJSON(); if (sj) return true;

    const ogType = attr('meta[property="og:type"]','content') || "";

    if (IS_AF) {
      const hasSfccPdp = document.querySelector('form[action*="Cart-AddProduct"]') ||
                         document.querySelector('input[name="pid"]');
      if (!(hasSfccPdp || /product/i.test(ogType) || ld)) return false;
    }

    if (IS_GAPF) {
      const urlOk = /\/product\.do\b/i.test(location.pathname) && /[?&]pid=\d+/.test(location.search);
      const hasAdd = document.querySelector('form[name="add-to-cart"], [data-test*="add-to-bag"], [aria-label*="add to bag" i]');
      if (!(urlOk || hasAdd || /product/i.test(ogType) || ld)) return false;
      if (/\/browse\/product\.do\b/i.test(location.pathname)) return true;
    }

    if (/product/i.test(ogType)) return true;

    const formish =
      document.querySelector('form[action*="/cart/add"]') ||
      document.querySelector('[name="add"]') ||
      document.querySelector('[data-add-to-cart]') ||
      document.querySelector("form.cart") ||
      document.querySelector("button.single_add_to_cart_button") ||
      document.querySelector('form[action*="Cart-AddProduct"]') ||
      document.querySelector('input[name="pid"]');
    if (formish) return true;

    const priceNodes = Array.from(document.querySelectorAll("span,div,p,strong,b"));
    let priceHits = 0;
    for (const el of priceNodes) {
      if (TOKEN_RE.test(el.textContent || "")) { priceHits++; if (priceHits > 10) break; }
    }
    if (priceHits > 10) return false;

    if (!document.querySelector("h1")) return false;
    const img = document.querySelector("picture img, img");
    const src = img?.getAttribute("src") || img?.src || "";
    if (!src || looksLikePixel(src)) return false;

    return true;
  }

  // ---------- image/title/brand ----------
  function extractTitle() {
    const og = attr('meta[property="og:title"]','content'); if (og) return og;
    const ld = parseLD(); if (ld?.name) return String(ld.name);
    const sj = parseShopifyProductJSON(); if (sj?.title) return String(sj.title);
    const mn = txt('[itemprop="name"]'); if (mn) return mn;
    return txt("h1") || document.title;
  }
  function extractBrand() {
    const ld = parseLD(); if (ld?.brand) return typeof ld.brand === "string" ? ld.brand : (ld.brand.name || "");
    const ogSite = attr('meta[property="og:site_name"]','content') || ""; if (ogSite) return ogSite;
    const sj = parseShopifyProductJSON(); if (sj?.vendor) return String(sj.vendor);
    return location.hostname.replace(/^www\./, "");
  }
  function extractImage() {
    const og = attr('meta[property="og:image"]','content') ||
               attr('meta[property="og:image:secure_url"]','content');
    if (og && !looksLikePixel(og)) return absUrl(og);

    const ld = parseLD();
    if (ld?.image) {
      const v = first(ld.image);
      const url = (typeof v === "string") ? v : (v && typeof v === "object" && v.url) ? v.url : "";
      if (url && !looksLikePixel(url)) return absUrl(url);
    }

    const sj = parseShopifyProductJSON();
    if (sj?.images?.length) {
      const v = first(sj.images);
      const url = (typeof v === "string") ? v : v?.src || v?.url || "";
      if (url && !looksLikePixel(url)) return absUrl(url);
    }

    const mi = microImage(); if (mi && !looksLikePixel(mi)) return mi;

    const imgEl = document.querySelector("picture img") || document.querySelector("img");
    if (imgEl) {
      const ss  = imgEl.getAttribute("srcset");
      const best= pickBestFromSrcset(ss);
      const src = absUrl(imgEl.getAttribute("src") || imgEl.src || "");
      if (best && !looksLikePixel(best)) return best;
      if (src  && !looksLikePixel(src))  return src;
    }
    const source = document.querySelector("picture source[srcset]");
    if (source) {
      const ss2 = source.getAttribute("srcset");
      const best2 = pickBestFromSrcset(ss2);
      if (best2 && !looksLikePixel(best2)) return best2;
    }

    const lazyImg = document.querySelector("img[data-src], img[data-original], img[data-lazy], img[data-srcset]");
    if (lazyImg) {
      const lazySrcset = lazyImg.getAttribute("data-srcset");
      const bestL = pickBestFromSrcset(lazySrcset);
      if (bestL && !looksLikePixel(bestL)) return bestL;
      const lazySrc = absUrl(
        lazyImg.getAttribute("data-src") ||
        lazyImg.getAttribute("data-original") ||
        lazyImg.getAttribute("data-lazy")
      );
      if (lazySrc && !looksLikePixel(lazySrc)) return lazySrc;
    }

    const preload = Array.from(document.querySelectorAll('link[rel="preload"][as="image"]'))
      .map(l => absUrl(l.getAttribute("href") || l.href))
      .find(href => href && !looksLikePixel(href));
    if (preload) return preload;

    const tw = attr('meta[name="twitter:image"]','content');
    if (tw && !looksLikePixel(tw)) return absUrl(tw);

    return "";
  }

  // ---------- site-specific price helpers ----------
  function extractPriceWalmart(MAIN) {
    MAIN ||= ($("main") || $("article") || document.body);

    // Prefer ARIA "current price"
    const aria = $('*[aria-label*="current price" i]', MAIN);
    const tAria = token(aria?.getAttribute?.("aria-label") || "");
    if (isValidNonZeroPrice(tAria)) return cleanPrice(tAria);

    // New price containers (avoid “was/strikethrough/save/finance”)
    const nodes = $$('[data-automation-id*="price"], [class*="price"], [id*="price"]', MAIN)
      .filter(el => {
        const bag = nodeTextBag(el);
        return !/(was|strikethrough|strike|compare|list|original|save|discount)/i.test(bag)
               && !isBnplNode(el) && TOKEN_RE.test(el.textContent||"");
      });
    const best = pickBestPriceTokenFrom(nodes, { preferMin: true, minCents: 0 });
    if (isValidNonZeroPrice(best)) return cleanPrice(best);

    // price-characteristic + price-mantissa
    const cInt = $('.price-characteristic[content]', MAIN)?.getAttribute("content");
    const cDec = $('.price-mantissa[content]', MAIN)?.getAttribute("content") || "00";
    if (cInt && /^\d+$/.test(cInt)) {
      const n = Number(`${cInt}.${cDec.padStart(2,"0")}`);
      if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
    }

    // Microdata/meta
    const mp = microPrice() ||
               attr('meta[itemprop="price"]','content') ||
               attr('meta[property="product:price:amount"]','content');
    if (mp) {
      const n = Number(mp); if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
      const tok = token(mp); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
    }
    return "";
  }

  function extractPriceTarget(MAIN) {
    MAIN ||= ($("main") || $("article") || document.body);

    // Strong aria fallback first
    const ariaEl = $('*[aria-label*="current price" i], *[aria-label*="price now" i], *[aria-label*="sale price" i]', MAIN);
    const ariaTok = token(ariaEl?.getAttribute?.("aria-label") || "");
    if (isValidNonZeroPrice(ariaTok)) return cleanPrice(ariaTok);

    // Explicit current/sale
    const good = $$(
      [
        '[data-test*="current-price"]',
        '[data-test*="sale-price"]',
        '[data-test*="price-now"]',
        '[class*="current-price"]',
        '[class*="sale-price"]'
      ].join(","),
      MAIN
    ).filter(el => !isBnplNode(el) && !isMembershipNode(el));
    const bestGood = pickBestPriceTokenFrom(good, {
      preferMin: true, minCents: 0, allowListish: true, dropSubDollarIfAlternative: true
    });
    if (isValidNonZeroPrice(bestGood)) return cleanPrice(bestGood);

    // Buy box scope
    const buyBox = $(
      [
        '[data-test*="buybox"]',
        '[data-test*="product-price"]',
        '[data-test*="pdp"]',
        '[data-test*="price"]',
        '[class*="price"]',
        '[id*="price"]'
      ].join(","),
      MAIN
    )?.closest("section,article,div,form") || MAIN;

    const nodes = $$(
      '[data-test*="price"], [class*="price"], [id*="price"], .price, span, div, b, strong, p',
      buyBox
    ).filter(el =>
      !isBnplNode(el) &&
      !isMembershipNode(el) &&
      !GIFTISH_RE.test(nodeTextBag(el)) &&
      !SHIPISH_RE.test(nodeTextBag(el))
    );

    const bestAny = pickBestPriceTokenFrom(nodes, {
      preferMin: true, minCents: 0, allowListish: true, dropSubDollarIfAlternative: true
    });
    if (isValidNonZeroPrice(bestAny)) return cleanPrice(bestAny);

    // Structured/meta fallbacks
    const ld = parseLD();
    if (ld?.offers) {
      const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers];
      for (const o of offers) {
        const p = o.price || o.lowPrice || o.highPrice || o?.priceSpecification?.price;
        if (p != null && p !== "") {
          const n = Number(p), cur = o.priceCurrency || "USD";
          if (Number.isFinite(n) && n > 0) return `${cur === "USD" ? "$" : cur} ${n.toFixed(2)}`;
          const tok = token(String(p)); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
        }
      }
    }
    const mp = microPrice() ||
               attr('meta[property="product:price:amount"]','content') ||
               attr('meta[property="og:price:amount"]','content') ||
               attr('meta[name="twitter:data1"]','content');
    if (mp) {
      const n = Number(mp); if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
      const tok = token(mp); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
    }

    return "";
  }

  function extractPriceMytheresa(MAIN) {
    MAIN ||= ($("main") || $("article") || document.body);
    const wrap =
      $('[data-test*="product-info"], [data-testid*="product-info"], .product-details, .pdp, .pdp-container', MAIN) ||
      $('[data-test*="pdp"]', MAIN) || MAIN;

    const priNodes = $$(
      [
        '[data-test*="price-current"]',
        '[data-testid*="price-current"]',
        '.price__current,.price-current,.ProductInformation__price,.product__price,.pdp__price',
        '[itemprop="price"]'
      ].join(","),
      wrap
    ).filter(el => !isListishNode(el) && !isBnplNode(el) && !isMembershipNode(el));

    const priTok = pickBestPriceTokenFrom(priNodes, { preferMin: true, minCents: 0 });
    if (isValidNonZeroPrice(priTok)) return cleanPrice(priTok);

    const ld = parseLD();
    if (ld?.offers) {
      const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers];
      for (const o of offers) {
        const p = o.price || o.lowPrice || o.highPrice || o?.priceSpecification?.price;
        if (p != null && p !== "") {
          const n = Number(p), cur = o.priceCurrency || "USD";
          if (Number.isFinite(n) && n > 0) return `${cur === "USD" ? "$" : cur} ${n.toFixed(2)}`;
          const tok = token(String(p)); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
        }
      }
    }

    const mp =
      microPrice() ||
      attr('meta[property="product:price:amount"]','content') ||
      attr('meta[property="og:price:amount"]','content');
    if (mp) {
      const n = Number(mp);
      if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
      const tok = token(mp); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
    }

    const nodes = $$(
      '[data-test*="price"],[data-testid*="price"],[class*="price"],[id*="price"],.price,span,div,b,strong,p'
    ).filter(el => !isListishNode(el) && !isBnplNode(el) && !isMembershipNode(el));
    const best = pickBestPriceTokenFrom(nodes, { preferMin: true, minCents: 0 });
    return isValidNonZeroPrice(best) ? cleanPrice(best) : "";
  }

  function extractPriceGapFamily(MAIN) {
    MAIN ||= ($("main") || $("article") || document.body);

    const aria = $('*[aria-label*="current price" i], *[aria-label*="price now" i]', MAIN);
    if (aria && !isBnplNode(aria)) {
      const t = token(aria.getAttribute("aria-label") || "");
      if (isValidNonZeroPrice(t)) return cleanPrice(t);
    }

    const strongFirst = [
      '.sale-price','.price--sale','.current-price','.price__current','.pdp-price__current',
      '[data-test*="price-now"]','[data-testid*="price-now"]',
      '[data-test*="current-price"]','[data-testid*="current-price"]','[data-qa*="current-price"]',
    ].map(sel => $(sel, MAIN)).filter(Boolean);
    const strong = pickBestPriceTokenFrom(strongFirst, { preferMin: true, minCents: 0 });
    if (isValidNonZeroPrice(strong)) return cleanPrice(strong);

    // Nearby scope
    const addBtn = $([
      "[data-action='add-to-cart']","[data-hook='add-to-cart']","#add-to-bag","#add-to-cart",
      "button.add-to-cart","[aria-label*='add to bag' i]","[aria-label*='add to cart' i]"
    ].join(","), MAIN);
    if (addBtn) {
      const scope = addBtn.closest("section,article,form,div") || MAIN;
      const nodes = $$("[class*='price'],[data-test*='price'],[data-testid*='price'], span,div,b,strong,p", scope)
        .filter(el => !isBnplNode(el) && !isMembershipNode(el) && !isPromoishNode(el) && !isListishNode(el));
      const best = pickBestPriceTokenFrom(nodes, { preferMin: true, minCents: 0 });
      if (isValidNonZeroPrice(best)) return cleanPrice(best);
    }

    // LD+JSON/meta
    const ld = parseLD();
    if (ld?.offers) {
      const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers];
      for (const o of offers) {
        const p = o.price || o.lowPrice || o.highPrice || o?.priceSpecification?.price;
        if (p != null && p !== "") {
          const n = Number(p);
          const cur = o.priceCurrency || "USD";
          if (Number.isFinite(n) && n > 0) return `${cur === "USD" ? "$" : cur} ${n.toFixed(2)}`;
          const tok = token(String(p)); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
        }
      }
    }

    const mp = microPrice() ||
               attr('meta[property="product:price:amount"]','content') ||
               attr('meta[property="og:price:amount"]','content');
    if (mp) {
      const n = Number(mp);
      if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
      const tok = token(mp); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
    }

    const nodes = $$(
      '[data-testid*="price"],[data-test*="price"],[itemprop*="price"],[class*="price"],[id*="price"],.price,.product-price,.pdp-price,.sale-price,.member-price,span,div,b,strong,p'
    ).filter(el => !isBnplNode(el) && !isMembershipNode(el) && !isPromoishNode(el) && !SAVEISH_RE.test(nodeTextBag(el)));
    const best = pickBestPriceTokenFrom(nodes, { preferMin: true, minCents: 0 });
    return isValidNonZeroPrice(best) ? cleanPrice(best) : "";
  }

  function extractPriceGiltRue() {
    const nodes = $$(
      '[data-testid*="price"],[data-test*="price"],[class*="price"],[id*="price"], .price, span, div, b, strong, p'
    ).filter(el => !isBnplNode(el) && !isMembershipNode(el) && !isListishNode(el) && !isBundleNode(el));
    const best = pickBestPriceTokenFrom(nodes, { preferMin: true, minCents: 1000 });
    return isValidNonZeroPrice(best) ? cleanPrice(best) : "";
  }

  // ==== A&F / Hollister price extractor (avoid “Save $…”) ====
  function extractPriceAbercrombieHollister(MAIN) {
    MAIN ||= ($("main") || $("article") || document.body);

    const wrap =
      $('[data-testid="product-price-text-wrapper"], .product-price-text-wrapper', MAIN) ||
      $('[data-testid="pdp-pricing"], [data-test="pdp-pricing"]', MAIN) ||
      $('[data-testid*="price"], [data-test*="price"]', MAIN)?.closest?.("section,article,div,form") ||
      MAIN;

    const BAD_RE = /\b(original|list|msrp|was|before|compare|strikethrough|strike|presale|pre[-\s]?sale|preorder|save|discount|%+\s*off)\b/i;

    const nodes = [
      // strong “current price / now” selectors first
      ...$$('[data-testid="current-price"]', wrap),
      ...$$('[data-test="current-price"]', wrap),
      ...$$('[data-testid="pdp-price-now"]', wrap),
      ...$$('[aria-label*="price now" i]', wrap),

      // existing candidates
      ...$$('[data-testid="product-price-text"]', wrap),
      ...$$('[data-variant]', wrap),
      ...$$('[class*="price"], [id*="price"]', wrap),
      ...$$('span,div,b,strong,p', wrap)
    ].filter(el => {
      if (!el) return false;
      const bag = nodeTextBag(el);
      if (isBnplNode(el) || isMembershipNode(el) || isPromoishNode(el)) return false;
      if (BAD_RE.test(bag) || BAD_RE.test(String(el.getAttribute?.("data-variant")||""))) return false;
      if (/(compare|strike|strikethrough|original|was|save|discount)/i.test((el.className||"")+" "+(el.id||""))) return false;
      return TOKEN_RE.test(el.textContent || el.getAttribute?.("content") || "");
    });

    const rank = (el) => {
      const bag  = nodeTextBag(el);
      const dv   = String(el.getAttribute?.("data-variant") || "").toLowerCase();
      const aria = String(el.getAttribute?.("aria-label") || "").toLowerCase();

      if (BAD_RE.test(bag) || BAD_RE.test(dv) || /\bprice\s*was\b/.test(aria)) return -1;
      if (/\bcurrent price|price now|now\b/.test(aria)) return 6; // bump
      if (/\bnow\b/.test(bag)) return 5;
      if (/\bcurrent\b/.test(dv) || /\bcurrent\b/.test(bag)) return 4;
      if (/\bsale|markdown|clearance|deal\b/.test(dv) || /\bsale|markdown|clearance|deal\b/.test(bag)) return 3;
      if (isCurrentishNode(el)) return 2;
      return 1;
    };

    const cands = [];
    for (const el of nodes) {
      const r = rank(el);
      if (r < 0) continue;
      let t = token(el.textContent || "") || token(el.getAttribute?.("content") || "");
      if (!t) for (const a of Array.from(el.attributes || [])) { t = token(a.value || ""); if (t) break; }
      if (isValidNonZeroPrice(t)) cands.push({ p: priceToCents(t), tok: cleanPrice(t), prio: r, el });
    }

    if (!cands.length) {
      const ariaTok = token($('*[aria-label*="current price" i], *[aria-label*="price now" i]', wrap)?.getAttribute("aria-label") || "");
      if (isValidNonZeroPrice(ariaTok)) return cleanPrice(ariaTok);
      return "";
    }

    cands.sort((a,b) => (b.prio - a.prio) || (a.p - b.p));
    const top = cands[0].prio;
    return cands.filter(c => c.prio === top).sort((a,b)=>a.p-b.p)[0]?.tok || "";
  }

  // ---------- price extractor ----------
  function extractPrice() {
    if (IS_GILT) {
      const gp = extractPriceGiltRue();
      if (isValidNonZeroPrice(gp)) return gp;
    }

    const MAIN = $("main") || $("article") || document.body;

    if (IS_WALMART) {
      const wm = extractPriceWalmart(MAIN);
      if (isValidNonZeroPrice(wm)) return wm;
    }
    if (IS_TARGET) {
      const tg = extractPriceTarget(MAIN);
      if (isValidNonZeroPrice(tg)) return tg;
    }
    if (IS_MYTHERESA) {
      const mt = extractPriceMytheresa(MAIN);
      if (isValidNonZeroPrice(mt)) return mt;
    }
    if (IS_NIKE) {
      const aria = $('div[aria-label*="current price" i]', MAIN)?.getAttribute("aria-label") || "";
      const ariaTok = token(aria);
      if (isValidNonZeroPrice(ariaTok)) return cleanPrice(ariaTok);
      const nikeCur = [
        '[data-testid="currentPrice-container"]','#price-container [data-testid="currentPrice-container"]',
        '[data-qa*="current-price"]','[data-test="product-price"]',
        '.is--current-price, .current-price, .product-price.is--current-price',
        '[data-testid*="price-current"]','[data-testid*="pdp-product-price"]'
      ].map(sel => $(sel, MAIN)).find(Boolean);
      if (nikeCur && !isBnplNode(nikeCur)) {
        const t = token(nikeCur.textContent || nikeCur.getAttribute?.("content") || "");
        if (isValidNonZeroPrice(t)) return cleanPrice(t);
      }
    }
    if (IS_ZARA) {
      const sheet = $('.zds-action-sheet-swipeable-container--open', MAIN) || $('.zds-action-sheet-swipeable-container[aria-modal="true"]', MAIN);
      if (sheet) {
        const selectedRow =
          sheet.querySelector('.size-selector-sizes-size--selected, [aria-pressed="true"], [aria-checked="true"], .is-selected, .selected') ||
          sheet.querySelector('.size-selector-sizes__size');
        const priceNode =
          selectedRow?.querySelector('[data-qa-id="price-container-current"] .money-amount__main, .price-current__amount .money-amount__main, .price-current .money-amount__main, .price__amount .money-amount__main, .price-current__amount, .price__amount, .money-amount__main');
        if (priceNode) {
          const t = token(priceNode.textContent || "");
          if (isValidNonZeroPrice(t)) return cleanPrice(t);
        }
      }
      const micro = $('[itemprop="price"]', MAIN);
      if (micro) {
        const c = micro.getAttribute("content");
        if (c) { const n = Number(c); if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`; }
        const t = token(micro.textContent || "");
        if (isValidNonZeroPrice(t)) return cleanPrice(t);
      }
      const zEl = [
        '.current-price, .price__current, .price-current',
        '[data-qa*="current-price"]','[data-testid*="price-now"]','[aria-label*="current price" i]'
      ].map(sel => $(sel, MAIN)).find(Boolean);
      if (zEl && !isBnplNode(zEl)) {
        const t = token(zEl.textContent || zEl.getAttribute?.("content") || "");
        if (isValidNonZeroPrice(t)) return cleanPrice(t);
      }
    }
    if (IS_AF) {
      const af = extractPriceAbercrombieHollister(MAIN);
      if (isValidNonZeroPrice(af)) return af;
    }
    if (IS_GAPF) {
      const gp = extractPriceGapFamily(MAIN);
      if (isValidNonZeroPrice(gp)) return gp;
    }

    // Structured data
    const ld = parseLD();
    if (ld?.offers) {
      const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers];
      for (const o of offers) {
        const p = o.price || o.lowPrice || o.highPrice || o?.priceSpecification?.price;
        if (p != null && p !== "") {
          const n = Number(p);
          const cur = o.priceCurrency || "USD";
          if (Number.isFinite(n) && n > 0) return `${cur === "USD" ? "$" : cur} ${n.toFixed(2)}`;
          const tok = token(String(p)); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
        }
      }
    }

    // Shopify JSON
    const sj = parseShopifyProductJSON();
    if (sj?.variants?.length) {
      const chosen = sj.variants.find(v => v.available && (v.featured || v.selected)) || sj.variants[0];
      if (chosen) {
        if (typeof chosen.price === "number" && chosen.price > 0) return centsToCurrency(chosen.price, sj.currency || "USD");
        if (typeof chosen.price === "string") {
          const n = Number(chosen.price); if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
          const tok = token(chosen.price); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
        }
        if (typeof chosen.compare_at_price === "number" && chosen.compare_at_price > 0) return centsToCurrency(chosen.compare_at_price, sj.currency || "USD");
        if (typeof chosen.compare_at_price === "string") {
          const n2 = Number(chosen.compare_at_price); if (Number.isFinite(n2) && n2 > 0) return `$ ${n2.toFixed(2)}`;
        }
      }
    }

    // Meta/micro
    const mp = microPrice() ||
               attr('meta[itemprop="price"]','content') ||
               attr('meta[property="product:price:amount"]','content') ||
               attr('meta[property="og:price:amount"]','content') ||
               attr('meta[name="twitter:data1"]','content');
    if (mp) {
      const n = Number(mp);
      if (Number.isFinite(n) && n > 0) return `$ ${n.toFixed(2)}`;
      const tok = token(mp); if (isValidNonZeroPrice(tok)) return cleanPrice(tok);
    }

    // Scoped heuristics
    const titleEl = $("h1,[itemprop='name']", MAIN) || MAIN;
    const addBtn = $([
      "#add-to-cart-button","[data-action='add-to-cart']","button.add-to-cart",
      "[data-button-action='add-to-cart']","[data-add-to-cart]","[data-hook='add-to-cart']",
      "#product-addtocart-button","[data-role='tocart']","[name='add']","#add-to-bag","#add-to-cart",
      "[data-qa*='add-to-cart']","[data-qa*='addToCart']","[data-testid*='add-to-cart']",
      "[data-test*='add-to-cart']",
      ".AddToCart__Button",".pdp-add-to-cart",
      "[aria-label*='add to cart' i]","[aria-label*='add to bag' i]","[aria-label*='add to basket' i]"
    ].join(","), MAIN);
    const scopes = [
      titleEl.closest("section, article, main, div, form") || MAIN,
      addBtn?.closest?.("section, article, main, div, form") || null
    ].filter(Boolean);
    for (const scope of scopes) {
      const nodes = $$(
        '[data-testid*="price"],[data-test*="price"],[itemprop*="price"],[class*="price"],[id*="price"],.price,.product-price,.pdp-price,.sale-price,.member-price,span,div,b,strong,p',
        scope
      ).filter(el =>
        !isBnplNode(el) && !isMembershipNode(el) && !isBundleNode(el) && !isPromoishNode(el) &&
        !SAVEISH_RE.test(nodeTextBag(el))
      );
      const best = pickBestPriceTokenFrom(nodes, { preferMin: (IS_ZARA || IS_NIKE || IS_AF || IS_GAPF), minCents: IS_GILT ? 1500 : 0 });
      if (isValidNonZeroPrice(best)) return cleanPrice(best);
    }

    const preferMin = IS_ZARA || IS_NIKE || IS_AF || IS_GAPF;
    const nodes = $$(
      '[data-testid*="price"],[data-test*="price"],[itemprop*="price"],[class*="price"],[id*="price"],.price,.product-price,.pdp-price,.sale-price,.member-price,span,div,b,strong,p'
    ).filter(el => !isBnplNode(el) && !isMembershipNode(el) && !isPromoishNode(el) && !SAVEISH_RE.test(nodeTextBag(el)));
    const best = pickBestPriceTokenFrom(nodes, { preferMin, minCents: IS_GILT ? 1500 : 0 });
    return isValidNonZeroPrice(best) ? cleanPrice(best) : "";
  }

  // ---------- item builder & send ----------
  function buildItem() {
    const ld = parseLD();
    const sj = parseShopifyProductJSON();
    const sku = (ld && (ld.sku || ld.mpn)) || (sj && (sj.id || sj.product_id)) || "";
    return {
      id: String(sku || location.href),
      title: extractTitle(),
      brand: extractBrand(),
      price: extractPrice(),
      img: extractImage(),
      link: location.href
    };
  }
  function sendItemSafe(item) {
    try {
      if (!chrome?.runtime?.id) { log("context invalidated — refresh page"); return; }
      chrome.runtime.sendMessage({ action: "ADD_ITEM", item, source: "inpage" }, () => void chrome.runtime?.lastError);
    } catch (e) { log("sendMessage exception", e); }
  }

  // ---------- dual-shot add flow ----------
  let sentQuick = false, sentSettled = false, lastKey = "", lastAt = 0;
  const debounce = (k, ms) => { const now = Date.now(); if (k === lastKey && now - lastAt < ms) return false; lastKey = k; lastAt = now; return true; };

  function settleThenScrape(ms) {
    const timeout = ms ?? (IS_GILT ? 2600 : (IS_NIKE || IS_ZARA) ? 2500 : IS_UNIQLO ? 3800 : IS_GAPF ? 3200 : IS_TARGET ? 3500 : 900);
    const strictPrice = IS_GILT;
    return new Promise((resolve) => {
      let done = false;
      let obs;
      const initial = buildItem();
      const initialOk = strictPrice
        ? (isValidNonZeroPrice(initial.price) && initial.img)
        : (initial.price || initial.img);
      if (initialOk) return resolve(initial);
      const timer = setTimeout(() => { if (!done) { done = true; obs?.disconnect?.(); resolve(buildItem()); } }, timeout);
      obs = new MutationObserver(() => {
        if (done) return;
        const item = buildItem();
        const ok = strictPrice ? (isValidNonZeroPrice(item.price) && item.img) : (item.price || item.img);
        if (ok) { clearTimeout(timer); done = true; obs.disconnect(); resolve(item); }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    });
  }

  const REQUIRE_STRICT_CLICK_HOSTS = /(\.|^)(mytheresa\.com|sezane\.com)$/i;

  function sendQuick() {
    if (REQUIRE_STRICT_CLICK_HOSTS.test(HOST) && !clickedRecently(5000)) return;
    if (!__UC_MODE.enabled) return;
    const allowOff = ALLOW_OFF_PDP_HOSTS.test(HOST);
    if (!allowOff && !looksLikePDP()) return;
    if (sentQuick) return;
    if (!debounce(location.href, 200)) return;
    if (DISABLE_QUICK_HOSTS.test(HOST)) return;
    const item = buildItem();
    if (!item.title) return;
    if (!isValidNonZeroPrice(item.price)) return;
    log("ADD_ITEM quick", item);
    sendItemSafe(item);
    sentQuick = true;
  }

  async function sendSettled() {
    if (!__UC_MODE.enabled) return;
    const allowOff = ALLOW_OFF_PDP_HOSTS.test(HOST);
    if (!allowOff && !looksLikePDP()) return;
    if (sentSettled) return;
    const item = await settleThenScrape();
    if (!item.title) return;
    log("ADD_ITEM settled", item);
    sendItemSafe(item);
    sentSettled = true;
  }

  async function sendSettledForced() {
    if (!__UC_MODE.enabled) return;
    if (sentSettled) return;
    const item = await settleThenScrape();
    if (!item.title) return;
    log("ADD_ITEM settled (forced)", item);
    sendItemSafe(item);
    sentSettled = true;
  }

  // ---------- cart/bag confirmations ----------
  let CART_COUNT_SNAPSHOT = null;
  function readCartLikeCount() {
    const selectors = [
      '[data-testid*="cart"]','[data-test*="cart"]','[aria-label*="cart"]','[id*="cart"]','[class*="cart"]',
      '[data-testid*="bag"]','[data-test*="bag"]','[aria-label*="bag"]','[id*="bag"]','[class*="bag"]',
      '[data-testid*="basket"]','[data-test*="basket"]','[aria-label*="basket"]','[id*="basket"]','[class*="basket"]',
      '#headerCartCount','#cart-qty','#cart-quantity','#bag-count','#bagCount',
      '[data-cart-count]','[data-qa*="cart-count"]','[class*="cart-count"]','[id*="cartCount"]','[id*="CartCount"]',
      '[data-test="bag-quantity"]','[data-test="cart-quantity"]',
      '#basket-count','#basketCount','.basket-count','.header__basket-qty'
    ].join(',');
    const nodes = $$(selectors);
    let best = null;
    for (const el of nodes) {
      const s = (
        (el.getAttribute?.("data-cart-count") || "") + " " +
        (el.getAttribute?.("aria-label") || "") + " " +
        (el.textContent || "")
      ).trim();
      const m = s.match(/(\d{1,3})/g);
      if (m && m.length) {
        const n = parseInt(m[m.length - 1], 10);
        if (Number.isFinite(n)) best = Math.max(best ?? 0, n);
      }
    }
    return best;
  }
  function watchForCartIncrement(windowMs = IS_GILT ? 3500 : IS_UNIQLO ? 4000 : IS_GAPF ? 4500 : 2500, pollMs = 150) {
    const startCount = readCartLikeCount();
    const start = Date.now();
    if (CART_COUNT_SNAPSHOT == null && startCount != null) CART_COUNT_SNAPSHOT = startCount;
    const timer = setInterval(() => {
      const now = Date.now();
      const cur = readCartLikeCount();
      if (cur != null && (CART_COUNT_SNAPSHOT == null || cur > CART_COUNT_SNAPSHOT || (startCount != null && cur > startCount))) {
        CART_COUNT_SNAPSHOT = cur;
        clearInterval(timer);
        sendSettledForced();
      } else if (now - start > windowMs) {
        clearInterval(timer);
      }
    }, pollMs);
  }
  function watchMiniCartOpen(windowMs = IS_GAPF ? 4000 : 2500) {
    const start = Date.now();
    const openish = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
      if (el.getAttribute?.("aria-hidden") === "true" || el.hasAttribute?.("inert")) return false;
      const r = el.getBoundingClientRect();
      const inView = r && r.width > 10 && r.height > 10 && r.bottom > 0 && r.right > 0 &&
                     r.top < (window.innerHeight || 0) && r.left < (window.innerWidth || 0);
      const cls = String(el.className || "");
      const OPEN_RE = /(open|opened|is-open|active|is-active|visible|shown|drawer--open|cart-open|mini-cart--open)/i;
      return inView && (OPEN_RE.test(cls) || el.getAttribute("role") === "dialog" || el.getAttribute("aria-modal") === "true");
    };
    const obs = new MutationObserver(() => {
      const panel = document.querySelector(
        '[data-qa*="mini-cart"],[data-testid*="mini-cart"],[id*="mini-cart"],[class*="mini-cart"],[class*="cart-drawer"],[data-test*="mini-cart"],[data-cy*="mini-cart"],[aria-label*="mini cart" i]'
      );
      if (openish(panel)) {
        obs.disconnect();
        sendSettledForced();
      } else if (Date.now() - start > windowMs) {
        obs.disconnect();
      }
    });
    obs.observe(document.documentElement, { childList:true, subtree:true, attributes:true });
  }
  function watchUniqloAddedOverlay(windowMs = 5000) {
    if (!IS_UNIQLO) return;
    const start = Date.now();
    const isVisible = (el) => el && (el.offsetParent !== null || getComputedStyle(el).visibility !== "hidden");
    const hit = () => {
      const panel = document.querySelector(".fr-ec-header-overlay");
      if (panel && isVisible(panel) && /added to (cart|bag)/i.test(panel.textContent || "")) return panel;
      const h5 = document.querySelector('#Added\\ to\\ cart, [id="Added to cart"]');
      if (h5 && isVisible(h5)) return h5;
      return null;
    };
    const initial = hit();
    if (initial) { sendSettledForced(); return; }
    const obs = new MutationObserver(() => { if (hit()) { obs.disconnect(); sendSettledForced(); } });
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    setTimeout(() => obs.disconnect(), windowMs);
  }

  // ---------- add/buy button detection ----------
  const STRICT_ADD_SEL = [
    "#add-to-cart-button","#add-to-bag","#add-to-cart","#product-addtocart-button",
    "button[data-action='add-to-cart']",
    "button[data-button-action='add-to-cart']",
    "[data-add-to-cart]", "[role='button'][data-add-to-cart]",
    "input[type='submit'][data-action='add-to-cart']",
    "input[type='submit'][data-add-to-cart]",
    "[role='button'][data-hook='add-to-cart']",
    ".single_add_to_cart_button",".add_to_cart_button",
    ".AddToCart__Button",".pdp-add-to-cart",
    "[data-qa*='add-to-cart']","[data-qa*='addToCart']",
    "[data-testid*='add-to-cart']","[data-test*='add-to-cart']",
    "[data-testid*='add-to-bag']","[data-test*='add-to-bag']","[data-qa*='add-to-bag']",
    "[aria-label*='add to cart' i]","[aria-label*='add to bag' i]","[aria-label*='add to basket' i]",
    "[aria-label*='shopping bag' i]"
  ].join(",");

  // Host-tight selectors
  const SEZANE_ADD_SEL = [
    "[data-cy*='add-to-basket']",
    "[data-test*='add-to-basket']",
    "[data-testid*='add-to-basket']",
    "[data-qa*='add-to-basket']",
    "[aria-label*='add to basket' i]",
    "[role='button'][data-cy*='add-to-basket']",
    "[role='button'][data-test*='add-to-basket']",
    "[role='button'][data-testid*='add-to-basket']",
    "form[action*='/basket'] button[type='submit']",
    "form[action*='/basket'] [type='submit']",
    "[type='submit'][name='addToBasket']",
    "button[type='submit'][name='add']"
  ].join(",");

  const MYT_ADD_SEL = [
  // common data-test/id
  "[data-test*='add-to-bag']",
  "[data-testid*='add-to-bag']",
  "[data-test*='addToShoppingBag']",
  "[data-testid*='addToShoppingBag']",

  // ARIA text
  "[aria-label*='add to bag' i]",
  "[aria-label*='add to shopping bag' i]",

  // explicit buttons often present on PDP
  "button[id*='add-to-shopping-bag']",
  "button[data-testid*='pdp-add-to-shopping-bag']",
  "button[name='addToBag']",

  // form submits (category/pdp fallbacks)
  "form[action*='/cart/add'] button[type='submit']",
  "form[action*='/cart/add'] [type='submit']",
  "form[action*='/shopping_bag/add'] button[type='submit']",
  "form[action*='/shopping_bag/add'] [type='submit']"
].join(",");

  const POS_L10N =
    /(add(?:ing)?\s*(?:to)?\s*(?:shopping\s*)?(?:bag|cart|basket)|buy\s*now|purchase|ajouter\s+au\s+panier|añadir(?:\s+al)?\s+(?:carrito|cesta)|aggiungi\s+al\s+carrello|in\s+den\s+warenkorb|カートに追加|加入(?:購物車|购物车)|장바구니에\s*담기|добавить\s+в\s+корзину)/i;

  const NEG =
    /\b(add to wish|wishlist|favorites|list|registry|address|payment|card|newsletter|discover|learn\s*more|see\s*more|view\s*(more|details)?|details|size\s*guide|find\s*(a\s*)?store|store\s*locator|notify\s*me|sold\s*out|pre[-\s]?order|preorder|coming\s*soon)\b/i;

  function isVariantUI(node) {
    if (!node || node.nodeType !== 1) return false;
    const sizeTokenRe = /\b(xxs|xs|s|m|l|xl|xxl|xxxl|[0-9]{1,2}|eu\s*\d+|us\s*\d+)\b/i;
    const looksLikeOptionControl = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag  = el.tagName;
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (tag === "SELECT" || tag === "OPTION") return true;
      if (role === "listbox" || role === "option" || role === "radiogroup" || role === "radio") return true;
      if (el.hasAttribute("aria-pressed") || el.hasAttribute("aria-selected")) return true;
      const text = (el.innerText || el.textContent || "").trim();
      if (sizeTokenRe.test(text)) return true;
      return false;
    };
    let cur = node;
    for (let i = 0; cur && i < 5; i++) {
      if (looksLikeOptionControl(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function pathClosest(evt, selector) {
    const path = (evt.composedPath && evt.composedPath()) || [];
    for (const n of path) if (n && n.nodeType === 1 && n.matches && n.matches(selector)) return n;
    return evt.target?.closest?.(selector) || null;
  }

  function elementIsInteractive(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === "BUTTON") return true;
    if (tag === "INPUT") {
      const t = (el.getAttribute("type") || "").toLowerCase();
      return t === "submit" || t === "button";
    }
    if (tag === "A" && el.hasAttribute("href")) return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "button") return true;
    if (el.hasAttribute("onclick")) return true;
    return false;
  }

  function looksLikeAdd(el) {
    if (!el || el.nodeType !== 1) return false;
    const s = [
      el.innerText || el.textContent || "",
      el.getAttribute?.("aria-label") || "",
      el.getAttribute?.("data-testid") || "",
      el.id || "",
      el.getAttribute?.("name") || "",
      el.getAttribute?.("class") || "",
      el.getAttribute?.("data-action") || "",
      el.getAttribute?.("data-hook") || "",
      el.getAttribute?.("data-role") || ""
    ].join(" ").toLowerCase();

    if (s.includes("adding")) return false;
    if (NEG.test(s)) return false;
    if (POS_L10N.test(s)) return true;

    if (/\badd-to-cart\b|\bproduct-form__submit\b|\bshopify-payment-button\b/.test(s)) return true;
    if (/\bsingle_add_to_cart_button\b|\badd_to_cart_button\b|\bwoocommerce\b/.test(s)) return true;
    if (/\bform-action-addToCart\b|\bdata-add-to-cart\b/.test(s)) return true;
    if (/\bproduct-addtocart-button\b|\btocart\b/.test(s)) return true;
    if (/\bsqs-add-to-cart-button\b|\bProductItem-addToCart\b/.test(s)) return true;
    if (/\badd-to-cart\b/.test(el.getAttribute?.("data-hook") || "")) return true;
    return false;
  }

  function closestActionEl(start) {
    const startEl = start && start.nodeType === 1 ? start : start?.parentElement || null;
    if (!startEl) return null;
    if (isVariantUI(startEl) || isVariantUI(startEl.parentElement)) return null;

    let el = startEl;
    for (let i = 0; i < 12 && el; i++) {
      if (i > 0 && isVariantUI(el)) return null;
      const addish = looksLikeAdd(el) || el.matches?.(STRICT_ADD_SEL);
      if (addish && elementIsInteractive(el)) {
        const disabled = el.hasAttribute?.("disabled") ||
          String(el.getAttribute?.("aria-disabled") || "").toLowerCase() === "true";
        if (!disabled) return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function isAddClick(evt) {
    if (evt.type === "click" && evt.button !== 0) return false;
    if (evt.type === "keydown" && evt.key !== "Enter" && evt.key !== " ") return false;

    // Strict hosts: just hit the host selectors, allow non-button wrappers
    if (STRICT_ADD_HOSTS.test(HOST)) {
      const hostSel = IS_SEZANE ? SEZANE_ADD_SEL : IS_MYTHERESA ? MYT_ADD_SEL : STRICT_ADD_SEL;
      const btn = pathClosest(evt, hostSel);
      if (!btn) return false;
      if (isVariantUI(evt.target)) return false;
      return true;
    }

    const actionEl = closestActionEl(evt.target);
    return !!actionEl && (actionEl.matches?.(STRICT_ADD_SEL) || looksLikeAdd(actionEl));
  }

  // ---------- in-page network hook ----------
  function injectInpageHook() {
    if (!ALLOW_OFF_PDP_HOSTS.test(HOST)) return;
    if (STRICT_CSP_HOSTS.test(HOST)) return; // do not inline-inject on strict CSP hosts

    try {
      const url = chrome.runtime.getURL("Inpage/pageHook.inpage.js");
      const s = document.createElement("script");
      s.src = url; s.async = false;
      (document.documentElement || document.head || document.body).appendChild(s);
    } catch {}
    try {
      chrome.runtime.sendMessage({ action: "INJECT_INPAGE_HOOK" }, () => void chrome.runtime?.lastError);
    } catch {}
  }

  // Accept legacy __UC_ADD_HIT and newer UnifiedCartPage ADD_EVENT
  window.addEventListener("message", (e) => {
    try {
      if (!e || !e.data || e.source !== window) return;
      const d = e.data;
      if (d.__UC_ADD_HIT || (d.source === "UnifiedCartPage" && (d.__UC_ADD_HIT || d.type === "ADD_EVENT"))) {
        try {
          chrome.runtime.sendMessage(
            { action: "PAGE_ADD_EVENT", via: "inpage", url: d.url || location.href },
            () => void chrome.runtime?.lastError
          );
        } catch {}
        setTimeout(sendSettledForced, 200);
      }
    } catch {}
  });

  // ---------- message nudges from background ----------
  function handleNudge(msg) {
    if (!__UC_MODE.enabled) return;
    const isAddTrig   = msg?.action === "ADD_TRIGGERED";
    const isBroadcast = msg?.action === "ADD_TRIGGERED_BROADCAST";
    const isSfccNudge = msg?.action === "SFCC_NETWORK_NUDGE";
    if (!isAddTrig && !isBroadcast && !isSfccNudge) return;

    if (IS_UNIQLO) watchUniqloAddedOverlay(6000);

    if (IS_SEZANE && !clickedRecently(5000)) {
      watchForCartIncrement(6000);
      watchMiniCartOpen(6000);
    }

    if (IS_MYTHERESA && !clickedRecently(5000)) {
      watchForCartIncrement(6000);
      watchMiniCartOpen(6000);
    }

    if (isBroadcast) {
      const mhost = String(msg.host || "").toLowerCase();
      if (mhost === "zara"   && !/(\.|^)zara\.(com|net)$/.test(HOST)) return;
      if (mhost === "mango"  && !/(\.|^)mango\.com$/.test(HOST) && !/(\.|^)shop\.mango\.com$/.test(HOST)) return;
      if (mhost === "uniqlo" && !/(\.|^)(uniqlo|fastretailing|elgnisolqinu)\.com$/.test(HOST)) return;
      if (mhost === "gilt"   && !/(\.|^)gilt\.com$/.test(HOST)) return;
    }

    if (IS_AMAZON && !amzClickedRecently()) return;

    if (STRICT_NUDGE_HOSTS.test(HOST) && !clickedRecently(5000)) {
      watchForCartIncrement(4500);
      watchMiniCartOpen(4500);
      return;
    }

    setTimeout(() => {
      const allowOff = ALLOW_OFF_PDP_HOSTS.test(HOST);
      if (allowOff && !looksLikePDP()) sendSettledForced();
      else sendSettled();
    }, 200);

    if (IS_UNIQLO) {
      setTimeout(() => { if (!sentSettled) sendSettledForced(); }, 1800);
      setTimeout(() => { if (!sentSettled) sendSettledForced(); }, 3600);
    }
  }

  // ---------- Sézane personalization ----------
  function watchSezanePersonalization(windowMs = 10000) {
    if (!IS_SEZANE) return;

    const hasPersonalizationUI = () => {
      const el = document.querySelector(
        [
          '[data-testid*="personal"]','[data-test*="personal"]','[id*="personal"]','[class*="personal"]',
          '[data-testid*="custom"]','[data-test*="custom"]','[id*="custom"]','[class*="custom"]',
          '[name*="monogram"]','[id*="monogram"]','[class*="monogram"]',
          '[name*="initial"]','[id*="initial"]','[class*="initial"]'
        ].join(",")
      );
      const t = (document.body?.innerText || "").toLowerCase();
      const textHit = /\b(personali[sz](e|ation)|customi[sz](e|ation)|monogram|initials|continue without|save (my|your)? personalization)\b/i.test(t);
      return !!el || textHit;
    };

    if (hasPersonalizationUI()) { sendSettledForced(); return; }

    const start = Date.now();
    const obs = new MutationObserver(() => {
      if (hasPersonalizationUI()) {
        obs.disconnect();
        sendSettledForced();
      } else if (Date.now() - start > windowMs) {
        obs.disconnect();
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    setTimeout(() => obs.disconnect(), windowMs + 200);
  }

  // ---------- add-ish entry point ----------
  function handleAddishEvent(e) {
    if (!__UC_MODE.enabled) return;

    const isSubmitAdd =
  e.type === "submit" &&
  (
    e.target?.matches?.(
      'form[action*="/cart/add"], form[action*="/shopping_bag/add"], form[action*="Cart-AddProduct"], form[action*="/basket"]'
    ) ||
    e.target?.querySelector?.('[name="pid"], [data-add-to-cart], [data-action="add-to-cart"]')
  );

    const addDetected = isSubmitAdd || isAddClick(e);
    if (!addDetected) return;

    lastAddClickTs = Date.now();

    if (ALLOW_OFF_PDP_HOSTS.test(HOST)) {
      watchForCartIncrement();
      watchMiniCartOpen();
      if (IS_UNIQLO) watchUniqloAddedOverlay(6000);
    }

    if (!DISABLE_QUICK_HOSTS.test(HOST)) sendQuick();
    setTimeout(sendSettled, 60);
  }

  // ---------- wire/unwire ----------
  function wireAll() {
    if (STATE.wired) return;
    for (const t of ["click", "pointerup", "touchend", "keydown", "submit"]) {
      on(document, t, handleAddishEvent, true);
    }
    try { chrome.runtime?.onMessage?.addListener?.(handleNudge); } catch {}
    STATE.wired = true;
  }
  function unwireAll() {
    if (!STATE.wired) return;
    offAll();
    try { chrome.runtime?.onMessage?.removeListener?.(handleNudge); } catch {}
    resetFlags();
    STATE.wired = false;
  }

  // ---------- SPA URL change watcher ----------
  let lastHref = location.href;
  function resetFlags() { sentQuick = false; sentSettled = false; lastKey = ""; lastAt = 0; }
  function onUrlMaybeChanged() {
    if (location.href !== lastHref) {
      lastHref = location.href;
      resetFlags();
    }
  }
  (function watchUrlChanges() {
    const _ps = history.pushState, _rs = history.replaceState;
    history.pushState = function (...a) { const r = _ps.apply(this, a); onUrlMaybeChanged(); return r; };
    history.replaceState = function (...a) { const r = _rs.apply(this, a); onUrlMaybeChanged(); return r; };
    window.addEventListener("popstate", onUrlMaybeChanged);
    window.addEventListener("hashchange", onUrlMaybeChanged);
    setInterval(onUrlMaybeChanged, 1000);
  })();

  // ---------- shopping mode toggle ----------
  try {
    chrome.storage?.sync?.get?.({ uc_enabled: true }, ({ uc_enabled }) => {
      __UC_MODE.enabled = !!uc_enabled;
      __UC_MODE.enabled ? wireAll() : unwireAll();
    });
    chrome.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === "sync" && "uc_enabled" in changes) {
        __UC_MODE.enabled = !!changes.uc_enabled.newValue;
        __UC_MODE.enabled ? wireAll() : unwireAll();
      }
    });
    chrome.runtime?.onMessage?.addListener?.((m) => {
      if (m?.action === "SHOPPING_MODE_CHANGED" || m?.type === "UC_SET_ENABLED") {
        __UC_MODE.enabled = !!(m.enabled ?? m.value);
        __UC_MODE.enabled ? wireAll() : unwireAll();
      }
    });
  } catch {}

  injectInpageHook();
  if (__UC_MODE.enabled && !STATE.wired) wireAll();

  // ---------- Debug helpers ----------
  window.__UC_GENERIC_DEBUG = () => {
    const ld = parseLD();
    const sj = parseShopifyProductJSON();
    const ogImg = attr('meta[property="og:image"]','content') || attr('meta[property="og:image:secure_url"]','content');
    const img = document.querySelector("picture img, img");
    const imgSrc = img?.getAttribute("src") || "";
    const imgSrcset = img?.getAttribute("srcset") || "";
    const source = document.querySelector("picture source[srcset]");
    const sourceSrcset = source?.getAttribute("srcset") || "";
    const picked = extractImage();
    const price = extractPrice();
    const out = {
      href: location.href,
      pdp: looksLikePDP(),
      ldPresent: !!ld,
      shopifyJson: !!sj,
      title: extractTitle(),
      brand: extractBrand(),
      price,
      ogImg,
      imgSrc, imgSrcset, sourceSrcset,
      picked
    };
    console.log("[UnifiedCart-Generic DEBUG]", out);
    return out;
  };

  // Console bridge (avoid inline scripts on strict CSP hosts)
  if (!window.__UC_DEBUG_BRIDGE__) {
    window.__UC_DEBUG_BRIDGE__ = true;

    window.addEventListener("message", (e) => {
      if (e.source !== window) return;
      const d = e.data || {};
      if (d && d.__UC_DEBUG_REQUEST__ === true) {
        try {
          const out = (window.__UC_GENERIC_DEBUG && window.__UC_GENERIC_DEBUG()) || {};
          console.log("[UnifiedCart-Generic DEBUG via bridge]", out);
          window.postMessage({ __UC_DEBUG_RESPONSE__: out }, "*");
        } catch (err) {
          console.warn("[UnifiedCart-Generic DEBUG bridge error]", err);
        }
      }
    });

    if (!STRICT_CSP_HOSTS.test(HOST)) {
      try {
        const url = chrome.runtime.getURL("Inpage/uc_debug_helper.inpage.js");
        const s = document.createElement("script");
        s.src = url; s.async = false;
        (document.documentElement || document.head || document.body).appendChild(s);
      } catch {}
    }
  }

  // Quick helpers
  window.__UC_FORCE_ADD = () => setTimeout(() => {
    if (ALLOW_OFF_PDP_HOSTS.test(HOST) && !looksLikePDP()) sendSettledForced(); else sendSettled();
  }, 200);
  window.__UC_CART_COUNT = readCartLikeCount;

  log("loaded", { host: HOST, href: location.href, pdp: looksLikePDP() });
})();