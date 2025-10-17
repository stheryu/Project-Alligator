// content-scripts/mytheresaAddListener.js
(() => {
  if (window.top !== window) return;

  const DEBUG = true;
  const log = (...a) => DEBUG && console.log("[UnifiedCart-Mytheresa]", ...a);

  // ---------- Safe send with storage fallback ----------
  const HAS_EXT = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);

  function saveToStorageDirect(item) {
    if (!chrome?.storage?.sync) return;
    try {
      chrome.storage.sync.get({ cart: [] }, (res) => {
        let items = Array.isArray(res.cart) ? res.cart : [];
        const id = String(item.id || "");
        const link = String(item.link || "");
        items = items.filter(it => String(it.id||"") !== id && String(it.link||"") !== link);
        items.push(item);
        chrome.storage.sync.set({ cart: items });
      });
    } catch {}
  }

  function sendItemSafe(item) {
    if (!HAS_EXT) return;
    try {
      chrome.runtime.sendMessage({ action: "ADD_ITEM", item }, () => void chrome.runtime?.lastError);
    } catch {
      saveToStorageDirect(item);
    }
  }

  // ---------- helpers ----------
  const $   = (s) => document.querySelector(s);
  const txt = (s) => ($(s)?.textContent || "").trim();
  const attr= (s,n)=> $(s)?.getAttribute(n) || "";
  const token = (s) => (String(s).match(/[$€£]\s?\d[\d,]*(?:\.\d{2})?/) || [""])[0];

  function extractProductId() {
    // Extract product ID from URL or page
    const urlMatch = location.pathname.match(/-p(\d+)/i);
    if (urlMatch) return urlMatch[1];
    
    // Try to extract from image alt text
    const img = $('.product__gallery__carousel__image');
    if (img) {
      const alt = img.getAttribute('alt') || '';
      const match = alt.match(/P\d+/);
      if (match) return match[0];
    }
    
    return location.href;
  }

  function extractTitle() {
    // Try to extract from image alt text first (most reliable)
    const img = $('.product__gallery__carousel__image');
    if (img) {
      const alt = img.getAttribute('alt') || '';
      if (alt && alt.includes('|')) {
        const title = alt.split('|')[0].trim();
        if (title && !title.includes('Mytheresa')) return title;
      }
    }
    
    // Fallback to other selectors
    const selectors = [
      'h1[data-testid="product-title"]',
      '.product-title h1',
      '[data-component="ProductDetail"] h1',
      'h1',
      'meta[property="og:title"]'
    ];
    
    for (const sel of selectors) {
      const el = $(sel);
      if (el) {
        if (sel.includes('meta')) {
          const content = el.getAttribute('content');
          if (content && !content.includes('Mytheresa')) return content;
        } else {
          const text = el.textContent?.trim();
          if (text && !text.includes('Mytheresa')) return text;
        }
      }
    }
    return document.title;
  }

  function extractBrand() {
    // Try to extract from image alt text first (most reliable)
    const img = $('.product__gallery__carousel__image');
    if (img) {
      const alt = img.getAttribute('alt') || '';
      if (alt && alt.includes('|')) {
        const brand = alt.split('|')[1].trim();
        if (brand && !brand.includes('Mytheresa')) return brand;
      }
    }
    
    // Fallback to other selectors
    const selectors = [
      '[data-testid="brand-name"]',
      '.brand-name',
      '[class*="brand"]',
      'meta[property="product:brand"]'
    ];
    
    for (const sel of selectors) {
      const el = $(sel);
      if (el) {
        if (sel.includes('meta')) {
          return el.getAttribute('content') || '';
        } else {
          const text = el.textContent?.trim();
          if (text) return text;
        }
      }
    }
    return '';
  }

  function extractImage() {
    // Mytheresa-specific image selectors
    const selectors = [
      '.product__gallery__carousel__image', // Main product image
      '.product__gallery__thumbscarousel__image', // Thumbnail image
      'meta[property="og:image"]'
    ];
    
    for (const sel of selectors) {
      const el = $(sel);
      if (el) {
        if (sel.includes('meta')) {
          return el.getAttribute('content') || '';
        } else {
          const src = el.src || el.getAttribute('src');
          if (src && !src.includes('logo') && !src.includes('icon')) {
            return src;
          }
        }
      }
    }
    return '';
  }

  function extractPrice() {
    // Mytheresa-specific price selectors
    const selectors = [
      '.pricing__prices__value--original .pricing__prices__price',
      '.pricing__prices__value--current .pricing__prices__price',
      '.pricing__prices__value--sale .pricing__prices__price',
      '.product-price',
      '.price',
      '[class*="price"]'
    ];
    
    for (const sel of selectors) {
      const el = $(sel);
      if (el) {
        const text = el.textContent?.trim();
        if (text && /[$€£]\s?\d/.test(text)) {
          return text;
        }
      }
    }
    return '';
  }

  function buildItem() {
    return {
      id: extractProductId(),
      title: extractTitle(),
      brand: extractBrand(),
      price: extractPrice(),
      img: extractImage(),
      link: location.href
    };
  }

  // ---------- CTA detection ----------
  const BUTTON_SELECTORS = [
    '[data-testid*="add-to-bag"]',
    '[data-testid*="add-to-cart"]',
    '[class*="add-to-bag"]',
    '[class*="add-to-cart"]',
    'button[class*="add"]',
    'div[class*="button"][class*="add"]'
  ].join(",");

  const ADD_TEXT_RE = /\badd to bag\b|\badd to cart\b|\badd\b(?!ing)/i;
  
  function nodeLooksLikeAdd(node) {
    if (!node || node.nodeType !== 1) return false;

    // direct selector match
    if (node.matches?.(BUTTON_SELECTORS)) return !isDisabled(node);

    // attribute/text hints
    const s = [
      node.textContent || "",
      node.getAttribute?.("aria-label") || "",
      node.getAttribute?.("id") || "",
      node.getAttribute?.("name") || "",
      node.getAttribute?.("class") || ""
    ].join(" ").toLowerCase();

    if (s.includes("adding")) return false;
    if (!ADD_TEXT_RE.test(s)) return false;
    return !isDisabled(node);
  }

  function isDisabled(el) {
    const aria = (el.getAttribute?.("aria-disabled") || "").toLowerCase() === "true";
    return aria || el.hasAttribute?.("disabled");
  }

  function getActionElFromEvent(e) {
    const path = (e.composedPath && e.composedPath()) || [];
    for (const n of path) {
      if (n && n.nodeType === 1 && nodeLooksLikeAdd(n)) return n;
    }
    return null;
  }

  // ---------- send strategy ----------
  let sentQuick = false, sentSettled = false;
  let lastKey = "", lastAt = 0;
  let lastAddClickTs = 0;

  const debounce = (key, ms) => {
    const now = Date.now();
    if (key === lastKey && now - lastAt < ms) return false;
    lastKey = key; lastAt = now; return true;
  };

  function settleThenScrape(ms = 900) {
    return new Promise((resolve) => {
      let resolved = false;
      const initial = buildItem();
      if (initial.price || initial.img) { resolved = true; return resolve(initial); }
      const timer = setTimeout(() => { if (!resolved) { resolved = true; obs.disconnect(); resolve(buildItem()); } }, ms);
      const obs = new MutationObserver(() => {
        if (resolved) return;
        const item = buildItem();
        if (item.price || item.img) { clearTimeout(timer); resolved = true; obs.disconnect(); resolve(item); }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    });
  }

  function sendQuick(reason = "ui-quick") {
    if (sentQuick) return;
    const key = extractProductId();
    if (!debounce(key, 200)) return;
    const item = buildItem(); 
    if (!item.title) return;
    
    // Debug: Show exactly what page we're on when adding item
    log("🔍 Adding item from page:", {
      url: location.href,
      pathname: location.pathname,
      title: document.title,
      isProductPage: isProductPage(),
      item: item
    });
    
    log("ADD_ITEM", reason, item);
    sendItemSafe(item);
    sentQuick = true;
  }

  async function sendSettled(reason = "ui-settled") {
    if (sentSettled) return;
    const key = extractProductId();
    if (!debounce(key, 600)) { /* allow one more later */ }
    const item = await settleThenScrape(1000);
    if (!item.title) return;
    log("ADD_ITEM", reason, item);
    sendItemSafe(item);
    sentSettled = true;
  }

  function resetFlags() { sentQuick = false; sentSettled = false; lastKey = ""; lastAt = 0; }

  // Check if we're on a product page - ULTRA STRICT
  function isProductPage() {
    // MUST have product ID in URL - this is the most reliable indicator
    const hasProductId = /-p\d+/.test(location.pathname);
    
    // MUST have product gallery image - this indicates it's a real product page
    const hasProductImage = $('.product__gallery__carousel__image') !== null;
    
    // MUST have product area - this indicates it's a product detail page
    const hasProductArea = $('.product__area') !== null;
    
    // MUST NOT be on cart, checkout, or other non-product pages
    const isNotCartPage = !location.pathname.includes('/cart') && 
                         !location.pathname.includes('/checkout') &&
                         !location.pathname.includes('/bag') &&
                         !location.pathname.includes('/wishlist');
    
    // ALL conditions must be true
    const isProduct = hasProductId && hasProductImage && hasProductArea && isNotCartPage;
    
    log("Product page detection:", {
      hasProductId,
      hasProductImage,
      hasProductArea,
      isNotCartPage,
      isProduct,
      url: location.pathname
    });
    
    return isProduct;
  }

  // ---------- event handlers ----------
  function onClick(e) {
    // left clicks only
    if (e.type === "click" && e.button !== 0) return;
    
    // Check if we're on a product page first
    const isProduct = isProductPage();
    
    if (!isProduct) {
      log("Not on product page, ignoring click on:", e.target);
      return;
    }
    
    const actionEl = getActionElFromEvent(e);
    if (!actionEl) {
      log("No add-to-cart button found for click on:", e.target);
      return;
    }

    log("✅ Add-to-cart button clicked on product page:", actionEl);
    lastAddClickTs = Date.now();
    sendQuick("ui-quick");
    setTimeout(() => sendSettled("ui-settled"), 160);
  }

  function onKeydown(e) {
    const k = e.key;
    if (k !== "Enter" && k !== " ") return;
    
    // Only work on product pages
    if (!isProductPage()) {
      log("Not on product page, ignoring keyboard event");
      return;
    }
    
    const actionEl = getActionElFromEvent(e);
    if (!actionEl) return;

    log("Add-to-cart button activated via keyboard on product page:", actionEl);
    lastAddClickTs = Date.now();
    sendQuick("ui-quick");
    setTimeout(() => sendSettled("ui-settled"), 160);
  }

  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeydown, true);

  // ---------- background nudges ----------
  chrome.runtime?.onMessage?.addListener?.((msg) => {
    if (msg?.action !== "ADD_TRIGGERED") return;
    if (Date.now() - lastAddClickTs > 3000) return; // ignore stray nudges
    setTimeout(() => sendSettled("webRequest"), 150);
  });

  // ---------- SPA URL changes → reset flags ----------
  let lastHref = location.href;
  const onUrlMaybeChanged = () => { if (location.href !== lastHref) { lastHref = location.href; resetFlags(); } };
  (function watchUrlChanges(){
    const _ps = history.pushState, _rs = history.replaceState;
    history.pushState = function(...a){ const r = _ps.apply(this,a); onUrlMaybeChanged(); return r; };
    history.replaceState = function(...a){ const r = _rs.apply(this,a); onUrlMaybeChanged(); return r; };
    window.addEventListener("popstate", onUrlMaybeChanged);
    window.addEventListener("hashchange", onUrlMaybeChanged);
  })();

  // Clear cart function for debugging
  window.clearAlligatorCart = () => {
    if (HAS_EXT) {
      chrome.runtime.sendMessage({ action: "CLEAR_CART" }, () => {
        log("Cart cleared");
      });
    }
  };

  // Manual clear cart function available
  // Run clearAlligatorCart() in console to clear cart if needed

  log("loaded", { href: location.href, isProductPage: isProductPage() });
  log("To clear cart, run: clearAlligatorCart()");
})();