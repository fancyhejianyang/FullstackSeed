(() => {
  const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const offerFrom = (href) => {
    try { return new URL(href, location.href).pathname.match(/\/offer\/(\d+)\.html/i)?.[1] || null; }
    catch { return null; }
  };
  const absolute = (value) => { try { return new URL(value, location.href).href; } catch { return ''; } };
  const visible = (node) => !!node && !!(node.offsetWidth || node.offsetHeight || node.getClientRects().length);

  /** 公司名、店铺名不是商品标题，建品时会被妙手判成"标题无效" */
  const COMPANY_NAME = /(有限公司|有限责任公司|股份公司|工厂|厂|商行|经营部|贸易商|旗舰店|专营店)$/;
  const stripSiteSuffix = (value) => clean(value)
    .replace(/\s*[-_|]\s*(阿里巴巴|1688|alibaba).*$/i, '')
    .replace(/^\s*【[^】]{1,20}】\s*/, '')
    .trim();

  /** 15×8 这类占位图、svg 图标一律不要，妙手拿到会当成商品图 */
  const isPlaceholderImage = (url) => {
    if (!url) return true;
    if (/\.svg(\?|#|$)/i.test(url)) return true;
    const tps = url.match(/tps-(\d+)-(\d+)/i);
    if (tps && (Number(tps[1]) < 120 || Number(tps[2]) < 120)) return true;
    return false;
  };

  /** alicdn 缩略图带 _400x400.jpg 后缀，去掉后缀就是原图 */
  const originalImage = (url) => url.replace(/_(\d+)x(\d+)(\.(?:jpg|jpeg|png|webp))$/i, '$3');

  const pickTitle = () => {
    const candidates = [
      document.querySelector('h1')?.textContent,
      document.querySelector('[class*="title"] h1')?.textContent,
      document.querySelector('[class*="product-title"],[class*="ProductTitle"],[class*="offer-title"]')?.textContent,
      document.querySelector('meta[property="og:title"]')?.content,
      document.title,
    ].map(stripSiteSuffix);
    for (const text of candidates) {
      if (text && text.length >= 6 && !COMPANY_NAME.test(text)) return text.slice(0, 300);
    }
    return (candidates.find(Boolean) || document.title || '').slice(0, 300);
  };

  const pickPrice = () => {
    const nodes = [...document.querySelectorAll('[class*="price"],[class*="Price"]')].filter(visible).slice(0, 24);
    for (const node of nodes) {
      const text = clean(node.textContent);
      if (!text || /运费|快递|物流|起批|成交/.test(text)) continue;
      const match = text.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/) || text.match(/^(\d+(?:\.\d{1,2})?)$/);
      if (!match) continue;
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0 && value < 100000) return value;
    }
    return undefined;
  };

  /** 详情页图集：先从轮播/缩略图容器取，取不到再退回页面里的 alicdn 大图 */
  const galleryImages = () => {
    const out = [];
    const push = (raw) => {
      const abs = absolute(raw);
      if (!abs || isPlaceholderImage(abs)) return;
      const full = originalImage(abs);
      if (!out.includes(full)) out.push(full);
    };
    const selectors = [
      '[class*="gallery"] img', '[class*="Gallery"] img',
      '[class*="thumbnail"] img', '[class*="Thumbnail"] img',
      '[class*="image-list"] img', '[class*="imageList"] img',
      '[class*="carousel"] img', '[class*="preview"] img',
    ];
    for (const selector of selectors) {
      for (const img of document.querySelectorAll(selector)) {
        push(img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || '');
        if (out.length >= 8) break;
      }
      if (out.length >= 8) break;
    }
    if (!out.length) {
      for (const img of document.querySelectorAll('img[src*="alicdn"]')) {
        const width = img.naturalWidth || img.width || 0;
        if (width && width < 200) continue;
        push(img.currentSrc || img.src);
        if (out.length >= 8) break;
      }
    }
    return out.slice(0, 8);
  };

  /** 规格：颜色/尺码这类可选值，交给后端拆 SKU；价格与库存不是规格，先剔掉 */
  const cleanSpec = (value) => clean(value)
    .replace(/[¥￥]\s*\d+(?:\.\d+)?/g, ' ')
    .replace(/库存\s*\d+\s*个?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const skuAttrs = () => {
    const out = [];
    const nodes = document.querySelectorAll(
      '[class*="sku"] [class*="item"], [class*="Sku"] [class*="item"], [class*="sku"] li, [class*="prop"] [class*="value"], [class*="propItem"] [class*="value"]',
    );
    for (const node of nodes) {
      if (!visible(node)) continue;
      const text = cleanSpec(node.getAttribute('title') || node.textContent || '').slice(0, 60);
      if (!text || text.length > 40) continue;
      if (out.includes(text)) continue;
      out.push(text);
      if (out.length >= 30) break;
    }
    return out;
  };

  /**
   * 商品属性表（材质/尺寸/重量/风格/型号…）。
   *
   * AI 要把 Temu 的尺寸、颜色、材质填出来，就必须有这份事实来源；
   * 只抓标题和图片时，这些项只能落进缺项等人补。
   */
  const ATTR_KEY = /^(材质|材料|规格|尺寸|重量|净重|毛重|颜色|风格|型号|品牌|产地|容量|图案|工艺|功能|适用|是否|上市|货号|产品类别|包装|长|宽|高)/;
  const attributePairs = () => {
    const out = [];
    const seen = new Set();
    const push = (name, value) => {
      const key = clean(name).replace(/[:：]$/, '').trim();
      const text = clean(value).slice(0, 200);
      if (!key || !text || key.length > 20 || seen.has(key)) return;
      seen.add(key);
      out.push({ name: key, value: text });
    };
    const nodes = [...document.querySelectorAll(
      '[class*="attribute"],[class*="Attribute"],[class*="props"],[class*="Props"],[class*="param"],[class*="Param"],[class*="detail"] li,[class*="Detail"] li,table tr',
    )].filter(visible).slice(0, 240);
    for (const node of nodes) {
      if (out.length >= 40) break;
      const text = clean(node.innerText || node.textContent || '');
      const match = text.match(/^([^:：]{1,20})[:：]\s*(.{1,200})$/);
      if (match && ATTR_KEY.test(match[1].trim())) { push(match[1], match[2]); continue; }
      // 两栏结构：<div><span>材质</span><span>塑料</span></div>
      const parts = [...node.children].map((child) => clean(child.textContent || '')).filter(Boolean);
      if (parts.length === 2 && ATTR_KEY.test(parts[0]) && parts[1].length <= 200) push(parts[0], parts[1]);
    }
    return out;
  };

  /** 详情描述原文：尺寸、净重、材质常只写在图文详情里 */
  const detailText = () => {
    const nodes = [...document.querySelectorAll(
      '#detailContent,[class*="detail-content"],[class*="detailContent"],[class*="desc-content"],[class*="detailDesc"],[class*="description"]',
    )].filter(visible);
    for (const node of nodes) {
      const text = clean(node.innerText || node.textContent || '');
      if (text && text.length >= 40) return text.slice(0, 3000);
    }
    return '';
  };

  /** 规格分组：颜色/尺码各自有哪些取值，比一长串扁平文本更能说明维度 */
  const skuGroups = () => {
    const groups = [];
    const boxes = [...document.querySelectorAll(
      '[class*="sku"] [class*="prop"],[class*="Sku"] [class*="prop"],[class*="skuProp"],[class*="sku-prop"]',
    )].filter(visible).slice(0, 8);
    for (const box of boxes) {
      const label = clean((box.querySelector('[class*="label"],[class*="name"],[class*="title"]') || {}).textContent || '').slice(0, 20);
      const values = [...box.querySelectorAll('li,span[title],[class*="value"],[class*="item"]')]
        .filter(visible)
        .map((node) => clean(node.getAttribute('title') || node.textContent || ''))
        .filter((text) => text && text.length <= 40);
      const unique = [...new Set(values)].slice(0, 30);
      if (unique.length) groups.push({ name: label, values: unique });
      if (groups.length >= 6) break;
    }
    return groups;
  };

  const cardTitle = (card) => {
    const raw = card?.querySelector('[title]')?.getAttribute('title')
      || card?.querySelector('h1,h2,h3,[class*="title"],[class*="Title"]')?.textContent
      || card?.textContent;
    return stripSiteSuffix(raw).slice(0, 300);
  };

  const cardImage = (card) => {
    for (const img of card?.querySelectorAll('img') || []) {
      const url = absolute(img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || '');
      if (!url || isPlaceholderImage(url)) continue;
      return originalImage(url);
    }
    return '';
  };

  const cardPrice = (card) => {
    const text = clean(card?.querySelector('[class*="price"],[class*="Price"]')?.textContent || '');
    const match = text.match(/(?:¥|￥)\s*(\d+(?:\.\d{1,2})?)/) || text.match(/\b(\d+\.\d{2})\b/);
    if (!match) return undefined;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : undefined;
  };

  const productPage = location.pathname.match(/\/offer\/(\d+)\.html/i);
  const found = new Map();

  if (productPage) {
    const images = galleryImages();
    found.set(productPage[1], {
      offerId: productPage[1],
      title: pickTitle(),
      detailUrl: `https://detail.1688.com/offer/${productPage[1]}.html`,
      imageUrl: images[0] || undefined,
      price: pickPrice(),
      currency: 'CNY',
      sourceSnapshot: {
        pageTitle: document.title,
        captureMode: 'detail',
        imageUrls: images,
        skuAttrs: skuAttrs(),
        skuGroups: skuGroups(),
        attributes: attributePairs(),
        description: detailText(),
        collectedAt: new Date().toISOString(),
      },
    });
  }

  for (const anchor of document.querySelectorAll('a[href*="/offer/"]')) {
    if (!visible(anchor)) continue;
    const offerId = offerFrom(anchor.href);
    if (!offerId || found.has(offerId)) continue;
    let card = anchor;
    for (let i = 0; i < 5 && card.parentElement; i++) {
      if (card.querySelector('img') && clean(card.innerText).length > 12) break;
      card = card.parentElement;
    }
    const title = cardTitle(card);
    if (!title || COMPANY_NAME.test(title)) continue;
    const imageUrl = cardImage(card);
    found.set(offerId, {
      offerId,
      title,
      detailUrl: `https://detail.1688.com/offer/${offerId}.html`,
      imageUrl: imageUrl || undefined,
      price: cardPrice(card),
      currency: 'CNY',
      sourceSnapshot: { pageTitle: document.title, captureMode: 'visible-list', imageUrls: imageUrl ? [imageUrl] : [] },
    });
    if (found.size >= 100) break;
  }

  return [...found.values()].slice(0, 100);
})();
