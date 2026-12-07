(() => {
  const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const offerFrom = (href) => {
    try {
      const url = new URL(href, location.href);
      const byPath = url.pathname.match(/\/offer\/(\d+)\.html/i)?.[1];
      if (byPath) return byPath;
      // 精选货源 / CPS 推广位是 activity.html?offerId=xxx，路径里没有 /offer/
      const byQuery = url.searchParams.get('offerId');
      return byQuery && /^\d+$/.test(byQuery) ? byQuery : null;
    } catch { return null; }
  };
  /**
   * 相对地址转绝对地址。
   * 空值必须直接返回空串：`new URL('', href)` 会解析成当前页面地址，
   * SKU 图缺失时就会把「详情页链接」当成图片存下来。
   */
  const absolute = (value) => {
    if (!value || typeof value !== 'string') return '';
    try { return new URL(value, location.href).href; } catch { return ''; }
  };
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

  /**
   * 页面自带的 UI 资源不是商品图。
   *
   * 详情页全页扫图时很容易捞到 tfs 图标、gw 网关图、以及 2070×486 这类广告条；
   * 它们的宽度往往比商品图还大，排到前面就会变成「主图」，列表里显示成一条横幅。
   */
  const isAssetImage = (url) => {
    if (/\/tfs\//i.test(url)) return true;
    if (/^https?:\/\/gw\.alicdn\.com\//i.test(url)) return true;
    const tps = url.match(/tps-(\d+)-(\d+)/i);
    if (tps) {
      const width = Number(tps[1]);
      const height = Number(tps[2]);
      if (width <= 256 && height <= 256) return true; // 小图标 / 二维码
      if (height / width < 0.5) return true;          // 宽扁广告条
    }
    return false;
  };

  const IMG_EXT = /\.(jpe?g|png|webp)$/i;
  /**
   * alicdn 在原图 URL 后面追加处理参数：xxx.jpg_400x400.jpg、xxx.jpg_.webp、
   * xxx.jpg_400x400.jpg_.webp。要逐层剥掉才是原图；剥完如果丢了扩展名就补回来，
   * 否则会拼出 xxx.jpg.jpg 这种取不到图的地址。
   */
  const originalImage = (url) => {
    let out = url;
    for (let i = 0; i < 3; i++) {
      let next = out.replace(/_\.webp$/i, '');
      if (next === out) {
        next = out.replace(/_(\d+)x(\d+)\.(jpe?g|png|webp)$/i, (match, width, height, ext, offset, whole) => (
          IMG_EXT.test(whole.slice(0, offset)) ? '' : `.${ext}`
        ));
      }
      if (next === out) break;
      out = next;
    }
    return out;
  };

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

  /**
   * 详情页图集：图集容器 → og:image → 全页 alicdn 大图 → 页面源码，四级兜底。
   *
   * 旧版只认 [class*="gallery"] 这类类名，详情页一改版、或主图还在懒加载没写进 src，
   * 就一张都取不到，采下来变成「有记录、没有图」。改成先按来源优先级收集候选，
   * 再排序取前 8 张：前一级没命中不会挡住后一级。
   */
  const galleryImages = () => {
    const seen = new Set();
    const picks = [];
    const add = (raw, rank) => {
      if (picks.length >= 8) return;
      const abs = absolute(raw);
      if (!abs || isPlaceholderImage(abs)) return;
      const full = originalImage(abs);
      if (!/alicdn\.com/i.test(full) || seen.has(full)) return;
      // 图集容器和 og:image 是页面明确声明的商品图，直接信任；全页扫图才需要挡 UI 资源
      if (rank >= 2 && isAssetImage(full)) return;
      seen.add(full);
      picks.push({ url: full, rank });
    };
    // src 常被写成空白 gif / data: 占位，真实地址在 data-ks-lazyload 这类属性上
    const srcOf = (img) => [
      img.getAttribute('src'), img.getAttribute('data-src'),
      img.getAttribute('data-lazy-src'), img.getAttribute('data-ks-lazyload'),
    ].find((value) => value && !/^data:/i.test(value.trim())) || '';

    // 1) 图集容器：轮播 / 缩略图 / 主图区
    const selectors = [
      '[class*="gallery"] img', '[class*="Gallery"] img',
      '[class*="thumbnail"] img', '[class*="Thumbnail"] img',
      '[class*="image-list"] img', '[class*="imageList"] img',
      '[class*="carousel"] img', '[class*="preview"] img',
      '[class*="mainPic"] img', '[class*="main-pic"] img', '[class*="picGallery"] img',
    ];
    for (const selector of selectors) {
      for (const img of document.querySelectorAll(selector)) {
        add(srcOf(img), 0);
        if (picks.length >= 8) break;
      }
    }

    // 2) og:image：详情页 head 里的主图声明，通常就是第一张
    add(document.querySelector('meta[property="og:image"]')?.content, 1);

    // 3) 全页 alicdn 图片：能解码出尺寸的按宽度降序；商品图目录 img/ibank 优先于其它素材
    const pageImgs = [...document.querySelectorAll(
      'img[src*="alicdn"], img[data-src*="alicdn"], img[data-ks-lazyload*="alicdn"]',
    )]
      .map((img) => ({ src: srcOf(img) || img.currentSrc || '', width: img.naturalWidth || img.width || 0 }))
      .filter((item) => item.src)
      .sort((a, b) => b.width - a.width);
    for (const { src, width } of pageImgs) {
      if (width && width < 200) continue; // 小图标、缩略图条不是商品图
      add(src, /\/img\/ibank\//i.test(src) ? 2 : 3);
    }

    // 4) 源码兜底：图集在 iframe / shadow DOM 里时 querySelectorAll 摸不到，地址仍会出现在内联 JSON
    if (picks.length < 3) {
      const html = document.documentElement?.innerHTML || '';
      const quoted = /https?:(?:\\?\/){2}[^\s"'<>\\]+?alicdn\.com(?:\\?\/)[^\s"'<>\\]+?\.(?:jpe?g|png|webp)/gi;
      for (const match of html.matchAll(quoted)) {
        add(match[0].replace(/\\\//g, '/'), 4);
        if (picks.length >= 8) break;
      }
    }

    return picks.sort((a, b) => a.rank - b.rank).slice(0, 8).map((pick) => pick.url);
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
  /** 表头单元格（"重量(g)"「尺寸(cm)」）不是属性值，抓下来会把属性表污染成「颜色 = 重量(g)」 */
  const HEADER_VALUE = /^(重量|尺寸|规格|材质|颜色|长|宽|高|净重|毛重)\s*[（(][^)）]{1,8}[)）]$/;
  const attributePairs = () => {
    const out = [];
    const seen = new Set();
    const push = (name, value) => {
      const key = clean(name).replace(/[:：]$/, '').trim();
      const text = clean(value).slice(0, 200);
      if (!key || !text || key.length > 20 || seen.has(key)) return;
      if (HEADER_VALUE.test(text)) return;
      seen.add(key);
      out.push({ name: key, value: text });
    };
    const nodes = [...document.querySelectorAll(
      '[class*="attribute"],[class*="Attribute"],[class*="props"],[class*="Props"],[class*="param"],[class*="Param"],[class*="detail"] li,[class*="Detail"] li,table tr',
    )].filter(visible).slice(0, 240);
    for (const node of nodes) {
      if (out.length >= 40) break;
      // 表格表头行（含 th）整行跳过，否则会把"颜色 | 重量(g)"当成一条商品属性
      if (node.tagName === 'TR' && node.querySelector('th')) continue;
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

  const GLOBAL_KEYS = ['__INIT_DATA__', '__GLOBAL_DATA__', '__APOLLO_DATA__', '__NEXT_DATA__', '__INITIAL_STATE__'];
  const INLINE_JSON = /(?:__INIT_DATA__|__GLOBAL_DATA__)\s*=\s*(\{[\s\S]{200,800000}?\})\s*;\s*<\/script>/;

  /** 同源 iframe 也纳入候选：详情主体常被塞进 iframe，只扫主文档会一无所获 */
  const frameDocuments = () => {
    const docs = [];
    for (const frame of document.querySelectorAll('iframe')) {
      try {
        const doc = frame.contentDocument;
        if (doc?.documentElement) docs.push({ src: frame.src || 'about:blank', doc });
      } catch { /* 跨域 iframe 读不到，跳过 */ }
    }
    return docs;
  };

  /**
   * 1688 详情页把商品事实放在内嵌 JSON 里（`__INIT_DATA__` 这类），DOM 只是它的渲染结果。
   * 从 DOM 抽 SKU 拿不到价格、库存和三围，类名一改还会整片失效。
   * 这里改成「按键名语义搜索」：不写死路径，只在对象树里找名字像 skuModel / packageInfo 的节点。
   */
  /**
   * 在源码里按关键词定位，向前找最近的 `{` 再做括号配对，截出完整对象。
   * 不依赖 `__INIT_DATA__` 这个变量名——数据被 webpack 收进模块时，变量名没了，字段名还在。
   */
  const jsonAround = (html, keyword) => {
    const at = html.indexOf(keyword);
    if (at < 0) return null;
    const start = html.lastIndexOf('{', at);
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    const limit = Math.min(html.length, start + 800_000);
    for (let index = start; index < limit; index += 1) {
      const char = html[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try { return JSON.parse(html.slice(start, index + 1)); } catch { return null; }
        }
      }
    }
    return null;
  };

  const pageModels = () => {
    const models = [];
    const push = (src, data) => {
      if (!data || typeof data !== 'object' || models.length >= 8) return;
      if (models.some((item) => item.data === data)) return;
      models.push({ src, data });
    };
    /** 源码兜底：字段名还在、变量名没了的情况 */
    const scanSource = (html, tag) => {
      if (!html || html.length > 4_000_000) return;
      for (const keyword of ['"skuProps"', '"skuInfoMap"', '"packageInfo"']) {
        const data = jsonAround(html, keyword);
        if (data) push(`${tag}:${keyword}`, data);
      }
    };
    for (const key of GLOBAL_KEYS) {
      try { push(key, window[key]); } catch { /* 被冻结或跨域，忽略 */ }
    }
    // 全局变量常被 webpack 收走，源码里的赋值语句仍在
    const html = document.documentElement?.innerHTML || '';
    const inline = html.match(INLINE_JSON);
    if (inline) { try { push('inline', JSON.parse(inline[1])); } catch { /* 不是合法 JSON */ } }
    scanSource(html, 'source');

    for (const { src, doc } of frameDocuments()) {
      for (const key of GLOBAL_KEYS) {
        try { push(`${src}#${key}`, doc.defaultView?.[key]); } catch { /* 忽略 */ }
      }
      const innerHtml = doc.documentElement?.innerHTML || '';
      if (innerHtml.length < 4_000_000) {
        const match = innerHtml.match(INLINE_JSON);
        if (match) { try { push(`${src}#inline`, JSON.parse(match[1])); } catch { /* 忽略 */ } }
        scanSource(innerHtml, src);
      }
    }
    return models;
  };

  /**
   * 提取失败时把页面结构回传，避免「采回来是空的但不知道为什么」。
   * 只在没采到结构化资料时附带，正常商品的快照里不会多这条噪音。
   */
  const diagnose = (models) => {
    const html = document.documentElement?.innerHTML || '';
    const hasKeyword = (word) => html.includes(word);
    let resources = [];
    try {
      resources = performance.getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((url) => /sku|detail|offer|product|mtop|h5api/i.test(url))
        .slice(0, 8);
    } catch { /* 老浏览器没有 performance API */ }
    // 页面上所有像三围/重量的候选值（键名=值），用来判断是真没数据还是字段名不同
    const measures = [];
    walkModels(models, (node) => {
      for (const [key, value] of Object.entries(node)) {
        if (!/(weight|length|width|height)/i.test(key)) continue;
        const number = positive(value);
        if (!number) continue;
        const pair = `${key}=${number}`;
        if (!measures.includes(pair)) measures.push(pair);
        if (measures.length >= 10) return true;
      }
      return undefined;
    });
    // SKU 对象的真实键名：三围如果藏在 SKU 里，看这里就知道该认哪个字段
    let skuKeys = [];
    walkModels(models, (node) => {
      const map = node.skuInfoMap ?? node.skuInfos ?? node.skuMap;
      if (!map || typeof map !== 'object') return;
      const first = Array.isArray(map) ? map[0] : Object.values(map)[0];
      if (first && typeof first === 'object') { skuKeys = Object.keys(first).slice(0, 40); return true; }
    });
    return {
      url: location.href,
      htmlLength: html.length,
      models: models.map((model) => model.src).slice(0, 8),
      globals: GLOBAL_KEYS.filter((key) => { try { return Boolean(window[key]); } catch { return false; } }),
      keywords: {
        skuProps: hasKeyword('skuProps'),
        skuInfoMap: hasKeyword('skuInfoMap'),
        packageInfo: hasKeyword('packageInfo'),
        packInfo: hasKeyword('packInfo'),
        packingInfo: hasKeyword('packingInfo'),
        logisticsInfo: hasKeyword('logisticsInfo'),
        shippingInfo: hasKeyword('shippingInfo'),
        volume: hasKeyword('volume'),
        weight: hasKeyword('weight'),
        sizeChart: hasKeyword('sizeChart'),
        skuModel: hasKeyword('skuModel'),
        categoryId: hasKeyword('categoryId'),
        windowInitData: hasKeyword('__INIT_DATA__'),
      },
      skuKeys,
      measures,
      // DOM 兜底匹配到的原文，用来核对「毛重 99999」这类值到底从哪来
      domPack: domPackTrace,
      scripts: document.querySelectorAll('script').length,
      iframes: document.querySelectorAll('iframe').length,
      resources,
    };
  };

  /** 广度优先遍历，限制节点数：详情页 JSON 很大，深递归会把页面卡住 */
  const walkModels = (models, visit, limit = 6000) => {
    const queue = models.map((model) => model.data);
    const seen = new Set();
    let count = 0;
    while (queue.length && count < limit) {
      const node = queue.shift();
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      count += 1;
      if (visit(node) === true) return;
      for (const value of Object.values(node)) {
        if (value && typeof value === 'object') queue.push(value);
      }
    }
  };

  const positive = (value) => {
    if (value === null || value === undefined || value === '') return undefined;
    const number = Number(String(value).replace(/[^\d.]/g, ''));
    return Number.isFinite(number) && number > 0 ? number : undefined;
  };

  /**
   * 三围重量字段名各版本叫法不同（packageLength / packLength / skuLength / length），
   * 写死名字一改版就取不到。这里按字段名模糊匹配。
   *
   * 两道闸拦住误抓：`maxWeight` 这类规则值（实测抓到过 weight=99999）不算商品尺寸；
   * 超过物理上限的值同样丢弃。写错数字比留空更难排查。
   */
  /** 过物理上限的值一律当没采到：1688 页面里 99999 这类是重量上限，不是商品重量 */
  const plausible = (value, max) => {
    const number = positive(value);
    return number && number <= max ? number : undefined;
  };

  const fuzzyMeasure = (object, patterns, max) => {
    if (!object || typeof object !== 'object') return undefined;
    for (const [key, value] of Object.entries(object)) {
      const lower = key.toLowerCase();
      if (!patterns.some((pattern) => lower.includes(pattern))) continue;
      if (/(max|min|limit|upper|lower|threshold|range)/.test(lower)) continue;
      const number = positive(value);
      if (!number || number > max) continue;
      return number;
    }
    return undefined;
  };
  /**
   * SKU 矩阵：颜色/规格 → 价格、库存、图、三围。
   * 一把抓全，缺哪个字段就留空，交给后面的 DOM 兜底和 AI 补。
   */
  const modelSku = (models) => {
    let model = null;
    walkModels(models, (node) => {
      const props = node.skuProps ?? node.skuProp ?? node.props;
      const map = node.skuInfoMap ?? node.skuInfos ?? node.skuMap;
      if (!Array.isArray(props) || !map || typeof map !== 'object') return;
      model = { props, map };
      return true;
    });
    if (!model) return {};

    const groups = [];
    for (const prop of model.props.slice(0, 4)) {
      const values = (Array.isArray(prop.value) ? prop.value : Array.isArray(prop.values) ? prop.values : [])
        .map((item) => ({
          name: clean(item.name ?? item.value ?? item.propValue ?? ''),
          imageUrl: absolute(item.imageUrl ?? item.image ?? '') || undefined,
        }))
        .filter((item) => item.name);
      const name = clean(prop.prop ?? prop.name ?? prop.propName ?? '');
      if (name && values.length) groups.push({ name, values: values.slice(0, 40) });
    }

    const entries = Array.isArray(model.map)
      ? model.map.map((value, index) => [String(index), value])
      : Object.entries(model.map);
    const skuInfo = [];
    for (const [rawKey, value] of entries.slice(0, 40)) {
      if (!value || typeof value !== 'object') continue;
      const pack = value.packageInfo ?? value.packInfo ?? {};
      // SKU 键是「颜色&gt;规格」这种拼接串，还原成可读的规格名
      const specAttrs = clean(String(rawKey).replace(/&gt;/g, '>').replace(/;/g, ' ')).slice(0, 80);
      // 规格名里常写着「尺寸【8*13*9cm】」，这是卖家唯一填过尺寸的地方
      const textMeasure = measureFromText(specAttrs);
      skuInfo.push({
        specAttrs: specAttrs && specAttrs !== '0' ? specAttrs : undefined,
        specId: value.specId ?? value.skuId ?? undefined,
        price: positive(value.price ?? value.discountPrice ?? value.promotionPrice ?? value.salePrice),
        stock: positive(value.canBookCount ?? value.stock ?? value.amount ?? value.quantity),
        imageUrl: absolute(value.imageUrl ?? value.image ?? '') || undefined,
        // 先按已知字段名取，取不到再按键名模糊匹配
        length: plausible(value.packageLength ?? pack.length ?? value.length, 500) ?? fuzzyMeasure(value, ['length'], 500) ?? textMeasure?.length,
        width: plausible(value.packageWidth ?? pack.width ?? value.width, 500) ?? fuzzyMeasure(value, ['width'], 500) ?? textMeasure?.width,
        height: plausible(value.packageHeight ?? pack.height ?? value.height, 500) ?? fuzzyMeasure(value, ['height'], 500) ?? textMeasure?.height,
        weight: plausible(value.weight ?? pack.weight ?? value.packageWeight, 300) ?? fuzzyMeasure(value, ['weight'], 300) ?? textMeasure?.weight,
      });
    }
    return { skuInfo: skuInfo.length ? skuInfo : undefined, skuGroups: groups.length ? groups : undefined };
  };

  /**
   * 包装三围与重量。
   *
   * 这是「写入妙手后尺寸重量不对」的根因：插件一直没采这两个字段，
   * 后端只能让 AI 估，估出来的数当然不准。妙手把三围放在 packageLength/Width/Height。
   */
  const PACK_KEY = /(pack|package|logistics|shipping|freight|delivery|包装|物流|运费)/i;
  const modelPackage = (models) => {
    let found = null;
    walkModels(models, (node) => {
      if (found) return;
      for (const [key, value] of Object.entries(node)) {
        if (!PACK_KEY.test(key) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
        const length = plausible(value.length ?? value.packageLength ?? value.packLength, 500) ?? fuzzyMeasure(value, ['length'], 500);
        const width = plausible(value.width ?? value.packageWidth ?? value.packWidth, 500) ?? fuzzyMeasure(value, ['width'], 500);
        const height = plausible(value.height ?? value.packageHeight ?? value.packHeight, 500) ?? fuzzyMeasure(value, ['height'], 500);
        const weight = plausible(value.weight ?? value.packageWeight ?? value.packWeight, 300) ?? fuzzyMeasure(value, ['weight'], 300);
        if (!length && !width && !height && !weight) continue;
        found = { length, width, height, weight };
        return;
      }
    });
    return found || undefined;
  };

  /**
   * 从规格名 / 描述文本里取卖家手填的「尺寸【8*13*9cm】」「毛重 0.5kg」。
   *
   * 1688 有大量商品不填结构化包装字段，尺寸就写在规格名或属性描述里。
   * 这条比 packageInfo 弱（可能是商品尺寸而非外箱），但比空着强——刊登本来就需要商品尺寸。
   */
  const measureFromText = (text) => {
    const source = clean(text).slice(0, 800);
    if (!source) return undefined;
    const found = {};
    const triple = source.match(/(?:包装尺寸|包装规格|外箱尺寸|规格尺寸|产品尺寸|尺寸)\s*[【\[(（]?\s*(\d+(?:\.\d+)?)\s*[×xX*＊]\s*(\d+(?:\.\d+)?)\s*[×xX*＊]\s*(\d+(?:\.\d+)?)\s*(mm|cm|厘米|毫米)?/i);
    if (triple) {
      const factor = /^(mm|毫米)$/i.test(triple[4] || '') ? 0.1 : 1;
      const length = plausible(Number(triple[1]) * factor, 500);
      const width = plausible(Number(triple[2]) * factor, 500);
      const height = plausible(Number(triple[3]) * factor, 500);
      if (length && width && height) Object.assign(found, { length, width, height });
    }
    const weight = source.match(/(?:毛重|净重|包装重量|重量)\s*[【\[(（]?\s*(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克)?/i);
    if (weight) {
      const grams = /^(g|克)$/i.test(weight[2] || '');
      const number = plausible(weight[1], grams ? 300_000 : 300);
      if (number) found.weight = grams ? Number((number / 1000).toFixed(3)) : number;
    }
    return Object.keys(found).length ? found : undefined;
  };

  /**
   * DOM 兜底：页面「包装信息」区块里的文字，形如「包装尺寸：30×20×10cm」「毛重：0.5kg」。
   *
   * 只认带「包装 / 外箱 / 毛重」前缀的值——裸「尺寸：30×20×10」多半是商品本身尺寸，
   * 拿它当包装三围写进妙手会被判成错值，比留空更难排查。
   */
  let domPackTrace = '';
  const domPackage = () => {
    const text = clean(document.body?.innerText || '').slice(0, 40000);
    const found = {};
    const triple = text.match(/(?:包装尺寸|包装规格|外箱尺寸|箱规)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)/);
    const weight = text.match(/(?:毛重|包装重量)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克)?/i);
    domPackTrace = `${triple?.[0] ?? ''}${weight?.[0] ?? ''}`.slice(0, 120);
    if (triple) {
      const length = plausible(triple[1], 500);
      const width = plausible(triple[2], 500);
      const height = plausible(triple[3], 500);
      if (length && width && height) {
        found.length = length;
        found.width = width;
        found.height = height;
      }
    }
    if (weight) {
      const grams = /^(g|克)$/i.test(weight[2] || '');
      const value = plausible(weight[1], grams ? 300_000 : 300);
      if (value) found.weight = grams ? Number((value / 1000).toFixed(3)) : value;
    }
    return Object.keys(found).length ? found : undefined;
  };

  /** 类目路径：模板匹配靠它判断品类，比从标题猜准得多 */
  const modelCategory = (models) => {
    const out = [];
    const push = (value) => {
      if (typeof value === 'string') {
        for (const part of value.split(/[>＞/]/)) {
          const text = clean(part);
          if (text && text.length <= 30 && !out.includes(text)) out.push(text);
        }
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string') push(item);
          else if (item && typeof item === 'object') push(item.name ?? item.cateName ?? item.categoryName);
        }
      }
    };
    walkModels(models, (node) => {
      if (out.length) return;
      for (const key of ['cateList', 'categoryPath', 'catePath', 'categoryName', 'cateName']) {
        if (node[key]) { push(node[key]); if (out.length) return; }
      }
    });
    // DOM 面包屑兜底：JSON 里没有时，页面顶部通常还有一条
    if (!out.length) {
      for (const anchor of document.querySelectorAll('[class*="breadcrumb"] a,[class*="crumb"] a')) {
        const text = clean(anchor.textContent || '');
        if (text && text.length <= 30 && !/首页|1688|阿里巴巴/.test(text) && !out.includes(text)) out.push(text);
      }
    }
    return out.slice(0, 6);
  };

  const cardTitle = (card) => {
    const raw = card?.querySelector('[title]')?.getAttribute('title')
      || card?.querySelector('h1,h2,h3,[class*="title"],[class*="Title"]')?.textContent
      || card?.textContent;
    return stripSiteSuffix(raw).slice(0, 300);
  };

  const cardImage = (card) => {
    for (const img of card?.querySelectorAll('img') || []) {
      // src 可能是空白 gif / data: 占位，真实地址在 data-* 上；非 http(s) 一律不当商品图
      const raw = [
        img.getAttribute('src'), img.getAttribute('data-src'),
        img.getAttribute('data-lazy-src'), img.getAttribute('data-ks-lazyload'),
      ].find((value) => value && !/^data:/i.test(value.trim())) || '';
      const url = absolute(raw);
      if (!/^https?:/i.test(url) || isPlaceholderImage(url)) continue;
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
    const models = pageModels();
    const fromModel = modelSku(models);
    const description = detailText();
    // 优先级：结构化包装字段 > 页面包装区块文字 > 描述/属性里的「尺寸【…】」
    const packageInfo = modelPackage(models) ?? domPackage() ?? measureFromText(description);
    const cateList = modelCategory(models);
    // 内嵌 JSON 里的 SKU 价是平台真实报价，比 DOM 里捡到的第一个数字可靠；取最低价做卡片价
    const modelPrices = (fromModel.skuInfo ?? []).map((sku) => sku.price).filter(Boolean);
    const price = modelPrices.length ? Math.min(...modelPrices) : pickPrice();
    found.set(productPage[1], {
      offerId: productPage[1],
      title: pickTitle(),
      detailUrl: `https://detail.1688.com/offer/${productPage[1]}.html`,
      imageUrl: images[0] || undefined,
      price,
      currency: 'CNY',
      sourceSnapshot: {
        pageTitle: document.title,
        captureMode: 'detail',
        imageUrls: images,
        skuAttrs: skuAttrs(),
        // 结构化 SKU 优先；页面结构认不出来时退回到 DOM 里扒的规格分组
        skuGroups: fromModel.skuGroups ?? skuGroups(),
        skuInfo: fromModel.skuInfo,
        packageInfo,
        cateList: cateList.length ? cateList : undefined,
        attributes: attributePairs(),
        description,
        diagnostics: fromModel.skuInfo && packageInfo?.length && packageInfo?.width && packageInfo?.height && packageInfo?.weight ? undefined : diagnose(models),
        collectedAt: new Date().toISOString(),
      },
    });
  }

  // 详情页链接有两种写法：/offer/123.html，以及推广位的 activity.html?offerId=123
  for (const anchor of document.querySelectorAll('a[href*="/offer/"], a[href*="offerId="]')) {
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
