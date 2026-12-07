import { Injectable } from '@nestjs/common';
import { Ali1688SearchService } from '../../alibaba1688/ali1688-search.service';
import { TemuSkuNormalizer } from './temu-sku-normalizer';

/**
 * 货源资料归一化。
 *
 * 拆自 `MiaoshouTemuFullService`。1688（含浏览器插件）采集下来的是「搜索摘要 + 原始快照」，
 * 字段口径和妙手公共采集箱不同；送给模型前先折成妙手同形状，模型看到的输入才一致，
 * 否则同一套 prompt 要同时兼容两种结构，缺项会明显变多。
 */
@Injectable()
export class MiaoshouSourceNormalizer {
  constructor(
    private readonly ali1688: Ali1688SearchService,
    private readonly skus: TemuSkuNormalizer,
  ) {}

  /** 从采集资料里抽取可用于类目匹配的文本，兼容详情接口的多层包装。 */
  collectSourceText(sourceData: unknown): string {
    const data = (sourceData ?? {}) as Record<string, any>;
    // 结构化事实优先：属性表与详情里就是类目词（材质/用途/款式），
    // 不要因为通用遍历的 60 段上限把它们挤掉。
    const head: string[] = [];
    if (typeof data.title === 'string') head.push(data.title.slice(0, 300));
    if (typeof data.sourceDescription === 'string') head.push(data.sourceDescription.slice(0, 800));
    if (Array.isArray(data.sourceAttributes)) {
      head.push((data.sourceAttributes as Array<Record<string, unknown>>)
        .map((item) => `${String(item?.name ?? '')}${String(item?.value ?? '')}`)
        .join(' '));
    }
    if (Array.isArray(data.sourceSpecGroups)) {
      head.push(JSON.stringify(data.sourceSpecGroups).slice(0, 500));
    }
    if (Array.isArray(data.specOptions)) head.push((data.specOptions as unknown[]).join(' ').slice(0, 500));
    if (typeof data.sourceSupplierLocation === 'string') head.push(data.sourceSupplierLocation);

    const chunks: string[] = [];
    const seen = new Set<object>();
    const walk = (value: unknown, depth: number) => {
      if (depth > 5 || chunks.length >= 60 || value === null || value === undefined) return;
      if (typeof value === 'string') { if (value.trim()) chunks.push(value.slice(0, 300)); return; }
      if (typeof value === 'number' || typeof value === 'boolean') return;
      if (typeof value !== 'object') return;
      if (seen.has(value as object)) return;
      seen.add(value as object);
      if (Array.isArray(value)) { for (const item of value.slice(0, 10)) walk(item, depth + 1); return; }
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (/^(imgUrls?|images?|skuMap|price|stock|ossMd5|mainImgVideoUrl)$/i.test(key)) continue;
        walk(item, depth + 1);
      }
    };
    walk(sourceData, 0);
    return [...head.filter(Boolean), ...chunks].join(' ').trim();
  }

  /**
   * 1688 商品属性表归一成 `[{ name, value }]`。
   *
   * 1688 详情接口不同版本分别返回 `attributes / attributeList / productAttribute`，
   * 元素形态有 `{ name, value }`、`{ attributeName, attributeValue }`，
   * 插件抓的是同一种键值对。统一折成一种形状，模型才不用兼容多套字段名。
   */
  extractAttributePairs(value: unknown): Array<{ name: string; value: string }> {
    const pairs: Array<{ name: string; value: string }> = [];
    const push = (name: unknown, rawValue: unknown) => {
      const key = String(name ?? '').replace(/[:：]\s*$/, '').trim();
      const text = String(rawValue ?? '').replace(/\s+/g, ' ').trim();
      if (!key || !text || key.length > 30 || text.length > 300) return;
      if (pairs.some((item) => item.name === key)) return;
      if (pairs.length >= 40) return;
      pairs.push({ name: key, value: text });
    };
    const walk = (node: unknown, depth: number) => {
      if (!node || depth > 3 || pairs.length >= 40) return;
      if (typeof node === 'string') {
        const match = node.match(/^\s*([^:：]{1,20})[:：]\s*(.+)$/);
        if (match) push(match[1], match[2]);
        return;
      }
      if (Array.isArray(node)) { node.slice(0, 60).forEach((item) => walk(item, depth + 1)); return; }
      if (typeof node !== 'object') return;
      const item = node as Record<string, unknown>;
      const name = item.name ?? item.attributeName ?? item.attrName ?? item.propName ?? item.key;
      const attributeValue = item.value ?? item.attributeValue ?? item.attrValue ?? item.propValue;
      if (name !== undefined && attributeValue !== undefined && typeof attributeValue !== 'object') {
        push(name, attributeValue);
        return;
      }
      for (const [key, entry] of Object.entries(item)) {
        if (typeof entry === 'string') push(key, entry);
        else walk(entry, depth + 1);
      }
    };
    walk(value, 0);
    return pairs;
  }

  /**
   * 三围重量只认正数。0、空串、"暂无" 都算没采到——
   * 把 0cm 写进妙手会被平台判成无效尺寸，比留空更难排查。
   */
  private measure(value: unknown): number | undefined {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
  }

  /**
   * 1688 搜索页/定时采集只落了列表摘要，没有商品属性表与详情。
   * 这类资料送进模型后，材质、尺寸、重量、颜色只能靠猜，最后整批落到缺项。
   * 转换前先用 1688 详情接口补一次事实资料；接口未配置或无权限时原样返回，不阻断流程。
   */
  async enrichAli1688Source(source: Record<string, unknown>): Promise<Record<string, unknown>> {
    const body = (source ?? {}) as Record<string, any>;
    const data = (body.productData && typeof body.productData === 'object' ? body.productData : body) as Record<string, any>;
    const snapshot = (data.raw && typeof data.raw === 'object' ? data.raw : {}) as Record<string, any>;
    const hasAttributes = this.extractAttributePairs(snapshot.attributes ?? snapshot.attributeList ?? data.attributes).length > 0;
    const hasDescription = String(snapshot.description ?? data.description ?? '').trim().length >= 20;
    const hasSku = (Array.isArray(snapshot.skuInfo) && snapshot.skuInfo.length > 0)
      || (Array.isArray(snapshot.skuAttrs) && snapshot.skuAttrs.length > 0)
      || (Array.isArray(snapshot.skuGroups) && snapshot.skuGroups.length > 0)
      || (Array.isArray(data.skuInfo) && data.skuInfo.length > 0);
    if (hasAttributes && hasDescription && hasSku) return source;
    const offerId = Number(data.offerId ?? body.offerId ?? snapshot.offerId ?? 0);
    if (!Number.isSafeInteger(offerId) || offerId <= 0) return source;
    if (typeof this.ali1688?.getProductDetail !== 'function') return source;

    try {
      const detail = await this.ali1688.getProductDetail({ offerId });
      const detailRaw = (detail.raw && typeof detail.raw === 'object' ? detail.raw : {}) as Record<string, any>;
      const attributes = detailRaw.attributes
        ?? detailRaw.attributeList
        ?? detailRaw.productAttribute
        ?? detailRaw.productAttributes
        ?? detailRaw.attributesList;
      const supplier = ((detail.supplier ?? detailRaw.supplierInfo ?? {}) || {}) as Record<string, any>;
      const skuInfo = Array.isArray(detail.skuInfo) && detail.skuInfo.length
        ? detail.skuInfo
        : (Array.isArray(data.skuInfo) ? data.skuInfo : []);
      const mergedRaw = {
        ...snapshot,
        ...(attributes ? { attributes } : {}),
        ...(detail.description ? { description: detail.description } : {}),
        ...(skuInfo.length ? { skuInfo } : {}),
        ...(Object.keys(supplier).length ? { supplierInfo: supplier } : {}),
        detailEnriched: true,
      };
      console.log(`[TemuFull] 1688 详情补采 offerId=${offerId} attributes=${this.extractAttributePairs(attributes).length} sku=${skuInfo.length}`);
      return {
        ...body,
        detailUrl: body.detailUrl ?? data.detailUrl ?? detail.detailUrl,
        productData: {
          ...data,
          title: data.title || detail.title || '',
          description: data.description || detail.description || '',
          skuInfo,
          supplier: data.supplier ?? (Object.keys(supplier).length ? supplier : undefined),
          raw: mergedRaw,
        },
      };
    } catch (error) {
      // 1688 接口未配置、无权限或超时：保持原资料，让模型按已有信息尽力转换
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`[TemuFull] 1688 详情补采失败 offerId=${offerId}：${reason.slice(0, 200)}`);
      return source;
    }
  }

  /**
   * 妙手采集箱详情归一化。
   *
   * 妙手返回的是 `sourceAttrs / notesText / notes / colorMap / sizeMap`，
   * 而给模型的指令里点名要的是 `sourceAttributes / sourceDescription / sourceSpecGroups`。
   * 名字对不上，模型虽然能"看到"整份 JSON，却抓不住这些结构化事实，
   * 结果就是材质、产地、规格维度大量进缺项或者靠图片猜。这里统一折成同一套字段名。
   */
  normalizeMiaoshouSource(source: Record<string, unknown>): Record<string, unknown> {
    const data = { ...(source ?? {}) } as Record<string, any>;

    // 1) 属性表：sourceAttrs 兜底 notesText（"Material：Plastic" 一行一条）
    const pairs: Array<{ name: string; value: string }> = [];
    const pushPair = (name: unknown, value: unknown) => {
      const n = String(name ?? '').trim();
      const v = String(value ?? '').trim();
      if (!n || !v || n.length > 20) return;
      if (pairs.some((item) => item.name.toLowerCase() === n.toLowerCase())) return;
      pairs.push({ name: n, value: v });
    };
    for (const item of Array.isArray(data.sourceAttrs) ? data.sourceAttrs : []) {
      pushPair((item as Record<string, unknown>)?.name, (item as Record<string, unknown>)?.value);
    }
    const notesText = String(data.notesText ?? '').trim();
    for (const line of notesText.split(/\r?\n/)) {
      const matched = line.match(/^\s*([^:：]{1,20})\s*[:：]\s*(.+?)\s*$/);
      if (matched) pushPair(matched[1], matched[2]);
    }
    for (const item of Array.isArray(data.sourceAttributes) ? data.sourceAttributes : []) {
      pushPair((item as Record<string, unknown>)?.name, (item as Record<string, unknown>)?.value);
    }

    // 2) 详情描述：notes 是 HTML（里面还夹着详情图），去掉标签只保留文字
    const html = String(data.notes ?? '');
    const plain = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    const description = [notesText, plain, String(data.sourceDescription ?? '')]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .slice(0, 3000);

    // 3) 规格维度：colorMap / sizeMap 才是"颜色有哪些、尺码有哪些"
    const groups: Array<{ name: string; values: string[] }> = [];
    const colorMap = data.colorMap && typeof data.colorMap === 'object' ? (data.colorMap as Record<string, any>) : null;
    if (colorMap) {
      const values = Object.values(colorMap)
        .map((item) => String((item as Record<string, unknown>)?.name ?? '').trim())
        .filter(Boolean);
      if (values.length) groups.push({ name: String(data.colorPropName || '颜色'), values });
    }
    const sizeMap = Array.isArray(data.sizeMap) ? (data.sizeMap as Array<Record<string, any>>) : [];
    if (sizeMap.length) {
      const values = sizeMap.map((item) => String(item?.name ?? '').trim()).filter(Boolean);
      if (values.length) groups.push({ name: String(data.sizePropName || '尺码'), values });
    }
    const specOptions = groups.length
      ? [...new Set(groups.flatMap((group) => group.values.map((value) => `${group.name}:${value}`)))].slice(0, 30)
      : undefined;

    // 4) SKU 包装尺寸：妙手把三围放在 packageLength/Width/Height，AI 要的是 length/width/height
    let skuMap: Record<string, any> | undefined;
    if (data.skuMap && typeof data.skuMap === 'object' && !Array.isArray(data.skuMap)) {
      skuMap = {};
      for (const [key, row] of Object.entries(data.skuMap as Record<string, any>)) {
        const item = { ...(row ?? {}) };
        if (!Number(item.length) && Number(item.packageLength)) item.length = Number(item.packageLength);
        if (!Number(item.width) && Number(item.packageWidth)) item.width = Number(item.packageWidth);
        if (!Number(item.height) && Number(item.packageHeight)) item.height = Number(item.packageHeight);
        if (!Number(item.weight) && Number(data.weight)) item.weight = Number(data.weight);
        skuMap[key] = item;
      }
    }

    // 5) 产地：属性表里的 Origin（如 "Guangdong, China"）就是产地依据
    const originPair = pairs.find((item) => /^(origin|产地|made in)$/i.test(item.name));
    const supplierLocation = String(data.sourceSupplierLocation ?? originPair?.value ?? '').trim();

    return {
      ...data,
      sourceAttributes: pairs.length ? pairs : data.sourceAttributes,
      sourceDescription: description || data.sourceDescription,
      sourceSpecGroups: groups.length ? groups : data.sourceSpecGroups,
      specOptions: specOptions ?? data.specOptions,
      sourceSupplierLocation: supplierLocation || data.sourceSupplierLocation,
      skuMap: skuMap ?? data.skuMap,
    };
  }

  /**
   * 1688（含浏览器插件）采集下来的是「搜索摘要 + 原始快照」，字段口径和妙手公共采集箱不同。
   * 送给模型前先折成妙手同形状的货源资料，模型看到的输入就和采集箱商品一致，
   * 转换质量才可控；否则同一套 prompt 要同时兼容两种结构，缺项会明显变多。
   */
  normalizeSourcingSource(source: Record<string, unknown>): Record<string, unknown> {
    const body = (source ?? {}) as Record<string, any>;
    // 两种入参都兼容：采集表整行（带 productData）或 productData 本身
    const data = (body.productData && typeof body.productData === 'object' ? body.productData : body) as Record<string, any>;
    const snapshot = (data.raw && typeof data.raw === 'object' ? data.raw : {}) as Record<string, any>;

    const title = String(data.title ?? body.title ?? '').trim();
    const titleTrans = String(data.titleTrans ?? '').trim();
    const offerId = String(data.offerId ?? body.offerId ?? snapshot.offerId ?? '').trim();
    const price = (data.price && typeof data.price === 'object' ? data.price : {}) as Record<string, any>;
    const collectPrice = Number(price.consignPrice ?? price.promotionPrice ?? price.price ?? snapshot.price ?? 0) || 0;

    // 插件里 h1/og:title 偶尔抓到的是公司名，这类标题对建品没用，退回页面标题
    const cleanTitle = (value: unknown) => String(value ?? '')
      .replace(/\s*[-_|]\s*(阿里巴巴|1688).*$/i, '')
      .replace(/^\s*【[^】]{1,20}】\s*/, '')
      .trim();
    const pageTitle = cleanTitle(snapshot.pageTitle);
    const looksLikeCompany = (value: string) => !value || value.length < 6 || /(有限公司|有限责任公司|股份公司|工厂|厂|商行|经营部|贸易商)$/.test(value);
    const productTitle = looksLikeCompany(cleanTitle(title)) && pageTitle ? pageTitle : cleanTitle(title);

    // 图片：主图 + 快照里能挖到的轮播/详情图；占位 svg 与几十像素的缩略图要剔掉，
    // 否则妙手拿到的是一张 15×8 的图标，商品页直接没图。
    const images: string[] = [];
    const isPlaceholder = (url: string) => {
      if (/\.svg(\?|#|$)/i.test(url)) return true;
      const tps = url.match(/tps-(\d+)-(\d+)/i);
      return Boolean(tps && (Number(tps[1]) < 120 || Number(tps[2]) < 120));
    };
    const pushImage = (value: unknown) => {
      if (typeof value === 'string') {
        if (/^https?:\/\//i.test(value) && !isPlaceholder(value) && !images.includes(value)) images.push(value);
      } else if (Array.isArray(value)) {
        value.forEach(pushImage);
      } else if (value && typeof value === 'object') {
        const item = value as Record<string, unknown>;
        pushImage(item.imageUrl ?? item.url ?? item.original ?? item.fullPathImageURI ?? item.imageURI);
      }
    };
    pushImage(body.imageUrl);
    pushImage(data.imageUrl);
    for (const key of ['images', 'imageUrls', 'imageList', 'gallery', 'carousel', 'detailImages', 'skuImages']) {
      pushImage(snapshot[key]);
    }

    // SKU：采集到的规格文本一条一个 SKU，规格名放在 specText 上，
    // 由 applyCategoryRules 里的 ensureSkuContract 统一重排成妙手要的 `${specId}:${序号}` 结构。
    // 尺寸重量一律留空进缺项，不替用户编数字。
    const skuInfo = Array.isArray(snapshot.skuInfo) ? snapshot.skuInfo : Array.isArray(data.skuInfo) ? data.skuInfo : [];
    const skuAttrs = Array.isArray(snapshot.skuAttrs) ? snapshot.skuAttrs.map((item: unknown) => this.skus.cleanSpecText(item)).filter(Boolean) : [];
    // 1688 插件把价格、库存和规格写在同一条文本里（如「BL-1001鳄鱼模型 66g¥6.8库存99994个」），
    // 直接当规格用会污染标题和 SKU 名，这里先剔掉价格与库存片段。
    const specOptions = [...new Set((skuInfo.length
      ? skuInfo.map((sku: unknown) => this.skus.cleanSpecText((sku as Record<string, any>)?.specAttrs ?? (sku as Record<string, any>)?.spec))
      : skuAttrs).filter(Boolean))].slice(0, 30);
    const skuMap: Record<string, Record<string, unknown>> = {};
    // SKU 行以 skuInfo 的原始顺序为准。specOptions 去过重，拿它当索引会在
    // 「多个 SKU 规格同名」时把价格和三围错配到别的规格上。
    const skuRows = skuInfo.length
      ? skuInfo.slice(0, 60).map((item: any, index: number) => ({
        specText: this.skus.cleanSpecText(item?.specAttrs ?? item?.spec) || `规格${index + 1}`,
        info: item,
      }))
      : (specOptions.length ? specOptions : ['标准']).map((specText: string) => ({ specText, info: undefined }));
    // 包装三围重量：插件从详情页内嵌 JSON 采到的是整包尺寸，同一商品所有 SKU 共用。
    // 单个 SKU 自带尺寸时优先用它。两者都没有才留空——不替用户编数字。
    const pack = (snapshot.packageInfo && typeof snapshot.packageInfo === 'object' ? snapshot.packageInfo : {}) as Record<string, unknown>;
    const packMeasures = {
      length: this.measure(pack.length ?? snapshot.packageLength),
      width: this.measure(pack.width ?? snapshot.packageWidth),
      height: this.measure(pack.height ?? snapshot.packageHeight),
      weight: this.measure(pack.weight ?? snapshot.packageWeight),
    };
    skuRows.forEach(({ specText, info }, index) => {
      skuMap[`0:${index}`] = {
        itemNum: offerId ? `${offerId}-${index + 1}` : `SKU${index + 1}`,
        imgUrl: String(info?.imageUrl ?? images[0] ?? '') || null,
        price: String(Number(info?.price ?? info?.consignPrice ?? 0) || collectPrice || ''),
        // 采到真实三围就写进去，写入妙手时不再由模型估——「尺寸重量不对」多半是这里空着
        length: this.measure(info?.length) ?? packMeasures.length ?? '',
        width: this.measure(info?.width) ?? packMeasures.width ?? '',
        height: this.measure(info?.height) ?? packMeasures.height ?? '',
        weight: this.measure(info?.weight) ?? packMeasures.weight ?? '',
        netWeight: null,
        specText: specText || undefined,
      };
    });

    const supplier = (data.supplier && typeof data.supplier === 'object' ? data.supplier : {}) as Record<string, any>;
    // 商品属性表是材质/尺寸/颜色最可靠的事实来源，必须原样带给模型；
    // 之前只把整份快照塞进上下文，属性表常被裁掉，模型只能把这些项列成缺项。
    const attributePairs = this.extractAttributePairs(
      snapshot.attributes ?? snapshot.attributeList ?? snapshot.productAttributes ?? data.attributes,
    );
    const description = String(snapshot.description ?? snapshot.detailText ?? data.description ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 3000);
    // 规格分组有两种形状：插件 DOM 版是 values: string[]，内嵌 JSON 版是 values: [{name, imageUrl}]。
    // 统一拍平成名字列表再交给模型，否则同一句提示词要兼容两种结构。
    const rawGroups = Array.isArray(snapshot.skuGroups) ? snapshot.skuGroups : Array.isArray(data.skuGroups) ? data.skuGroups : [];
    const specGroups = rawGroups
      .map((group: any) => ({
        name: String(group?.name ?? group?.prop ?? '').slice(0, 20),
        values: (Array.isArray(group?.values) ? group.values : [])
          .map((value: any) => (typeof value === 'string' ? value : String(value?.name ?? value?.value ?? '')))
          .filter(Boolean)
          .slice(0, 40),
      }))
      .filter((group) => group.values.length);
    const supplierLocation = String(supplier.location ?? snapshot.location ?? snapshot.supplierLocation ?? '').trim();

    return {
      ...data,
      title: productTitle || titleTrans || (offerId ? `1688商品 ${offerId}` : '1688商品'),
      titleTrans: titleTrans || undefined,
      itemNum: offerId || undefined,
      detailUrl: String(data.detailUrl ?? body.detailUrl ?? snapshot.sourcePage ?? '') || undefined,
      price: collectPrice || undefined,
      imgUrls: images,
      skuMap,
      /** 采集到的规格文本：只用于让模型把「多规格可选」写进标题，不生成多个 SKU */
      specOptions: specOptions.length > 1 ? specOptions : undefined,
      /** 商品属性表（材质/尺寸/风格/型号等），模型据此填官方属性与 SKU 尺寸重量 */
      sourceAttributes: attributePairs.length ? attributePairs : undefined,
      /** 详情描述原文：尺寸、净重、材质常只写在详情里 */
      sourceDescription: description || undefined,
      /** 规格分组（颜色/尺码及其取值），比扁平 specOptions 更能说明维度 */
      sourceSpecGroups: specGroups.length ? specGroups : undefined,
      /** 供应商所在地：用于推断产地省份 */
      sourceSupplierLocation: supplierLocation || undefined,
      attributes: [],
      saleAttributes: [],
      sourceType: 'ali1688',
      sourceOfferId: offerId || undefined,
      sourceSupplier: String(supplier.companyName ?? snapshot.companyName ?? '') || undefined,
      sourceNote: images.length ? undefined : '采集记录里没有可用商品图，写入前请先补图',
    };
  }

}
