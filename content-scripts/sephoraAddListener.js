// content-scripts/sephoraAddListener.js
(() => {
  if (window.top !== window) return;

  const DEBUG = true;
  const log = (...a) => DEBUG && console.log("[UnifiedCart-Sephora]", ...a);
  const HAS_EXT = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);

  // --- helpers ---
  const $   = (s) => document.querySelector(s);
  const $$  = (s) => Array.from(document.querySelectorAll(s));
  const txt = (s) => ($(s)?.textContent || "").trim();
  const attr= (s,n)=> $(s)?.getAttribute(n) || "";
  const token = (s) => (String(s).match(/[$€£]\s?\d[\d.,]+/) || [""])[0];
  const normT = (t) => (Array.isArray(t) ? t : (t ? [t] : [])).map(v => String(v).toLowerCase());
  const first= (a) => Array.isArray(a) ? a[0] : a;

  function findProductNode(node) {
    try {
      if (!node || typeof node !== "object") return null;
      if (normT(node["@type"]).includes("product")) return node;
      if (Array.isArray(node)) { for (const x of node) { const hit = findProductNode(x); if (hit) return hit; } }
      else {
        if (node["@graph"]) { const hit = findProductNode(node["@graph"]); if (hit) return hit; }
        for (const k of Object.keys(node)) { const hit = findProductNode(node[k]); if (hit) return hit; }
      }
    } catch {}
    return null;
  }
  
  function parseLD() {
    const scripts = Array.from(document.querySelectorAll('script[type*="ld+json"]'));
    for (const s of scripts) {
      try {
        const json = JSON.parse((s.textContent || "").trim());
        const prod = findProductNode(json);
        if (prod) return prod;
      } catch {}
    }
    return null;
  }

  // Sephora PDP detection - more robust
  const isPDP = () => {
    // Check for product-specific patterns
    if (/\/product\//i.test(location.pathname)) return true;
    if (/\/products\//i.test(location.pathname)) return true;
    if (parseLD()) return true;
    
    // Check for Sephora-specific product indicators
    if ($('[data-comp="ProductHero"]')) return true;
    if ($('[data-testid="product-details"]')) return true;
    if ($('.css-1m3s3w4')) return true; // Sephora product container
    if ($('[data-at="product_name"]')) return true;
    
    // Check for add to basket button
    if ($('[data-at="add_to_basket"]')) return true;
    if ($('button[data-testid="add-to-bag"]')) return true;
    
    return false;
  };

  function extractTitle() {
    // Try multiple selectors for Sephora's dynamic structure
    const selectors = [
      '[data-at="product_name"]',
      'h1[data-testid="product-name"]',
      '.css-1m3s3w4 h1',
      '[data-comp="ProductHero"] h1',
      'h1',
      'meta[property="og:title"]'
    ];
    
    for (const sel of selectors) {
      const el = $(sel);
      if (el) {
        if (sel.includes('meta')) {
          const content = el.getAttribute('content');
          if (content && !content.includes('Sephora')) return content;
        } else {
          const text = el.textContent?.trim();
          if (text && !text.includes('Sephora')) return text;
        }
      }
    }
    
    return attr('meta[property="og:title"]','content') || document.title;
  }

  function extractBrand() {
    const ld = parseLD();
    if (ld?.brand) return typeof ld.brand === "string" ? ld.brand : (ld.brand.name || "");
    
    // Sephora-specific brand selectors
    const brandSelectors = [
      '[data-at="brand_name"]',
      '[data-testid="brand-name"]',
      '.css-1m3s3w4 [data-at="brand_name"]',
      '[data-comp="ProductHero"] [data-at="brand_name"]',
      'a[href*="/brand/"]'
    ];
    
    for (const sel of brandSelectors) {
      const el = $(sel);
      if (el) {
        const text = el.textContent?.trim();
        if (text) return text;
      }
    }
    
    return "";
  }

  function extractImage() {
    // More permissive image filtering for Sephora
    const isProductImage = (src) => {
      if (!src) return false;
      const s = src.toLowerCase();
      
      // Definitely avoid these patterns
      if (s.includes('logo') || s.includes('icon') || s.includes('16x') || s.includes('32x') || s.includes('favicon')) return false;
      if (s.includes('pixel') || s.includes('1x1') || s.includes('spacer') || s.includes('beacon')) return false;
      if (s.includes('data:') || s.endsWith('.svg')) return false;
      
      // Prefer these patterns (but don't require them)
      if (s.includes('product') || s.includes('item') || s.includes('sku')) return true;
      if (s.includes('image') || s.includes('photo') || s.includes('jpg') || s.includes('jpeg') || s.includes('png') || s.includes('webp')) return true;
      
      // For Sephora, be more permissive - include most images that aren't clearly logos
      if (!s.includes('sephora') && !s.includes('brand') && s.length > 20) return true;
      
      return false;
    };

    // Try structured data first
    const ld = parseLD();
    if (ld?.image) {
      const images = Array.isArray(ld.image) ? ld.image : [ld.image];
      for (const img of images) {
        const url = typeof img === "string" ? img : (img.url || "");
        if (url && isProductImage(url)) return url;
      }
    }

    // Try meta tags
    const ogImg = attr('meta[property="og:image"]','content');
    if (ogImg && isProductImage(ogImg)) return ogImg;

    // Try Sephora-specific image selectors
    const imageSelectors = [
      '[data-comp="ProductHero"] img',
      '.css-1m3s3w4 img',
      '[data-testid="product-image"]',
      '.product-image img',
      '[data-at="product_image"] img',
      '.product-gallery img',
      '.product-media img',
      '.image-gallery img',
      'picture img',
      '.hero-image img',
      '[class*="product"][class*="image"] img'
    ];

    for (const sel of imageSelectors) {
      const img = $(sel);
      if (img) {
        const src = img.getAttribute("src") || img.src || "";
        if (src && isProductImage(src)) return src;
        
        // Check srcset for better quality
        const srcset = img.getAttribute("srcset");
        if (srcset) {
          const srcsetUrls = srcset.split(',').map(s => s.trim().split(' ')[0]);
          for (const url of srcsetUrls) {
            if (url && isProductImage(url)) return url;
          }
        }
      }
    }

    // Fallback to any img but filter out logos
    const allImgs = $$('img');
    for (const img of allImgs) {
      const src = img.getAttribute("src") || img.src || "";
      if (src && isProductImage(src)) return src;
    }

    return "";
  }

  function extractPrice() {
    // Enhanced price extraction to avoid false positives
    const isValidPrice = (text) => {
      if (!text) return false;
      const s = String(text).trim();
      // Avoid BNPL, membership, and other non-product pricing
      if (/afterpay|klarna|affirm|sezzle|quadpay|zip\s*pay|shop\s*pay|paypal\s*pay/i.test(s)) return false;
      if (/membership|subscribe|trial|shipping\s*pass/i.test(s)) return false;
      if (/list|msrp|compare|original|was|before/i.test(s)) return false;
      if (/pixel|1x1|spacer|beacon/i.test(s)) return false;
      return /[$€£]\s?\d/.test(s);
    };

    // Try structured data first
    const ld = parseLD();
    if (ld?.offers) {
      const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers];
      for (const o of offers) {
        const p = o.price || o.lowPrice || o.highPrice || o?.priceSpecification?.price;
        if (p != null && p !== "") {
          const n = Number(p);
          const cur = o.priceCurrency || "USD";
          const priceStr = Number.isFinite(n) ? `${cur === "USD" ? "$" : cur} ${n.toFixed(2)}` : token(String(p));
          if (isValidPrice(priceStr)) return priceStr;
        }
      }
    }

    // Try meta tags
    const metaPrice = attr('meta[itemprop="price"]','content') ||
                     attr('meta[property="product:price:amount"]','content') ||
                     attr('meta[property="og:price:amount"]','content');
    if (metaPrice && isValidPrice(metaPrice)) {
      const n = Number(metaPrice);
      return Number.isFinite(n) ? `$ ${n.toFixed(2)}` : token(metaPrice);
    }

    // Try Sephora-specific price selectors
    const priceSelectors = [
      '[data-at="current_price"]',
      '[data-testid="current-price"]',
      '.css-1m3s3w4 [data-at="current_price"]',
      '[data-comp="ProductHero"] [data-at="current_price"]',
      '.price-current',
      '.current-price',
      '[class*="price"][class*="current"]'
    ];

    for (const sel of priceSelectors) {
      const el = $(sel);
      if (el && isValidPrice(el.textContent)) {
        return token(el.textContent);
      }
    }

    // Fallback: scan all elements but filter carefully
    const candidates = $$('[class*="price"], [data-testid*="price"], span, div')
      .map(el => el.textContent?.trim())
      .filter(Boolean)
      .filter(isValidPrice);

    return candidates.length > 0 ? token(candidates[0]) : "";
  }

  function buildItem() {
    const ld = parseLD();
    const sku = ld?.sku || ld?.mpn || "";
    return {
      id: sku || location.href,
      title: extractTitle(),
      brand: extractBrand(),
      price: extractPrice(),
      img: extractImage(),
      link: location.href
    };
  }

  function sendItemSafe(item) {
    if (!HAS_EXT) { log("context invalidated — refresh page"); return; }
    try {
      chrome.runtime.sendMessage({ action: "ADD_ITEM", item }, () => {
        if (chrome.runtime?.lastError) log("sendMessage lastError", chrome.runtime.lastError.message);
      });
    } catch (e) {
      log("sendMessage exception", e);
    }
  }

  // Dual shot strategy for Sephora
  let sentQuick = false, sentSettled = false, lastAt = 0, lastKey = "";
  const debounce = (key, ms) => { const now = Date.now(); if (key===lastKey && now-lastAt<ms) return false; lastKey=key; lastAt=now; return true; };
  
  function settleThenScrape(ms=1200) {
    return new Promise((resolve) => {
      let done=false;
      const initial = buildItem();
      if (initial.price || initial.img) { done=true; return resolve(initial); }
      const timer = setTimeout(() => { if (!done){ done=true; obs.disconnect(); resolve(buildItem()); }}, ms);
      const obs = new MutationObserver(() => {
        if (done) return;
        const item = buildItem();
        if (item.price || item.img) { clearTimeout(timer); done=true; obs.disconnect(); resolve(item); }
      });
      obs.observe(document.documentElement, { childList:true, subtree:true, attributes:true });
    });
  }
  
  function sendQuick()   { 
    if (!isPDP() || sentQuick) return; 
    if (!debounce(location.href,200)) return; 
    const item = buildItem(); 
    if (!item.title) return; 
    log("ADD_ITEM quick", item); 
    sendItemSafe(item); 
    sentQuick = true; 
  }
  
  async function sendSettled(){ 
    if (!isPDP() || sentSettled) return; 
    if (!debounce(location.href,600)) return; 
    const item = await settleThenScrape(); 
    if (!item.title) return; 
    log("ADD_ITEM settled", item); 
    sendItemSafe(item); 
    sentSettled = true; 
  }

  // Enhanced button detection for Sephora
  const POS = /\badd to basket\b|\badd to bag\b|\bbuy now\b|\bpurchase\b/i;
  const NEG = /\b(add to wish|wishlist|favorites|list|registry|add address|add payment|notify|email)\b/i;
  
  function looksLikeAdd(node) {
    if (!node || node.nodeType !== 1) return false;
    const s = [
      node.textContent || "",
      node.getAttribute?.("aria-label") || "",
      node.getAttribute?.("data-testid") || "",
      node.getAttribute?.("data-at") || "",
      node.getAttribute?.("id") || "",
      node.getAttribute?.("name") || "",
      node.getAttribute?.("class") || ""
    ].join(" ").toLowerCase();
    
    if (s.includes("adding")) return false;
    if (NEG.test(s)) return false;
    return POS.test(s);
  }
  
  function pathHasAdd(e){
    const path = (e.composedPath && e.composedPath()) || [];
    for (const n of path) if (looksLikeAdd(n)) return true;
    return false;
  }

  // Event listeners
  ["mousedown","pointerdown","touchstart"].forEach(t => 
    document.addEventListener(t, e => { if (pathHasAdd(e)) sendQuick(); }, true)
  );
  ["click","pointerup","touchend","submit","keydown"].forEach(t => 
    document.addEventListener(t, e => { if (pathHasAdd(e)) setTimeout(sendSettled, 140); }, true)
  );

  // Handle background nudges
  chrome.runtime?.onMessage?.addListener?.((msg) => {
    if (msg?.action === "ADD_TRIGGERED") {
      setTimeout(() => sendSettled(), 150);
    }
  });

  log("loaded", { href: location.href, isPDP: isPDP() });
})();
