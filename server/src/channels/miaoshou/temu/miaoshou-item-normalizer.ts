import { Injectable } from '@nestjs/common';
import { MiaoshouOriginService, type OriginCountry } from './miaoshou-origin.service';
import { TemuSkuNormalizer } from './temu-sku-normalizer';
import {
  alignMaterialAttribute,
  collectAttributes,
  reconcileMissingFields,
  sanitizeSaleAttributes,
  splitCategoryRules,
  type AttributeDefault,
} from './temu-attribute-rules';

export type ItemNormalizeContext = {
  /** 妙手类目规则原始响应（可能裹了一层 data） */
  categoryRules: unknown;
  /** 店铺与站点属于项目侧事实，模型给的不算 */
  shopTarget: { shopId: number; site: string } | null;
  categoryId: string;
  /** 模板里配的属性默认值 */
  attributeDefaults?: AttributeDefault[];
  /** 模板里配的默认产地，模型丢字段时兜底 */
  originFallback?: { country?: string; province?: string };
  /** 模板里配的默认包装尺寸重量（cm / g） */
  defaultPackage?: {
    length?: number;
    width?: number;
    height?: number;
    weight?: number;
  } | null;
  /** 预取的产地字典，不传就自己拉（10 分钟缓存） */
  originCountries?: OriginCountry[];
  /** 货源原文（标题/详情/属性表拼起来的文本）：用于把模型写错的材质纠正回原文口径 */
  sourceText?: string;
};

/**
 * 把模型输出折成妙手能接受的 siteCollectItemInfo。
 *
 * 拆自 `MiaoshouTemuFullService.applyCategoryRules`。这一步做的事按顺序是：
 * 产地归一 → 属性/销售属性按规则校验 → 缺项整理 → SKU 契约与尺寸重量兜底 → 平台必填项默认值。
 * 纯规则部分在 `temu-attribute-rules.ts`，这里只负责把它们和产地字典、SKU 整形器串起来。
 */
@Injectable()
export class MiaoshouItemNormalizer {
  constructor(
    private readonly origins: MiaoshouOriginService,
    private readonly skus: TemuSkuNormalizer,
  ) {}

  async normalize(
    info: Record<string, unknown>,
    context: ItemNormalizeContext,
  ): Promise<Record<string, unknown>> {
    const { categoryRules, shopTarget, categoryId } = context;
    const attributeDefaults = context.attributeDefaults ?? [];
    const originFallback = context.originFallback ?? {};
    const defaultPackage = context.defaultPackage ?? null;
    const originCountries =
      context.originCountries ??
      (await this.origins.loadOriginCountries().catch(() => []));

    // 产地先归一：国家折成 ISO 两位码，省份折成妙手地区 ID；
    // 后面的必填判定要按折算后的值判断，否则拿到中文省份名会误判成"没填"。
    // 模型经常把产地原样丢掉，这时回落到模板里配的默认产地——它本来就是运营定的业务事实。
    const source: Record<string, unknown> = { ...info };
    source.productOriginCountry =
      this.origins.normalizeCountry(info.productOriginCountry) ||
      this.origins.normalizeCountry(originFallback.country);
    const provinceInput =
      String(info.productOriginProvince ?? '').trim() ||
      String(originFallback.province ?? '').trim();
    const provinceCode = this.origins.resolveProvinceCode(
      originCountries,
      source.productOriginCountry,
      provinceInput,
    );
    if (provinceCode) source.productOriginProvince = provinceCode;

    const { productRules, saleRules } = splitCategoryRules(categoryRules);

    const collected = collectAttributes(
      Array.isArray(source.attributes)
        ? (source.attributes as Record<string, unknown>[])
        : [],
      productRules,
      attributeDefaults,
    );
    const attributes = collected.attributes;
    const defaultedAttributeFields = [...collected.defaulted];

    // 条件属性是双向的：showCondition 只说"父属性取某值时子属性可见"，
    // 反过来子属性一旦有值，父属性也必须落在允许取值上，否则妙手直接拒。
    const ensured = this.skus.ensureParentAttributes(
      attributes.map((attr) => ({
        pid: Number(attr.pid),
        vid: Number(attr.vid),
        name: String(attr.name ?? ''),
        value: String(attr.value ?? ''),
      })),
      productRules,
    );
    if (ensured.added.length) {
      attributes.splice(0, attributes.length, ...ensured.attributes);
      defaultedAttributeFields.push(...ensured.added);
    }

    // 材质纠正要放在联动之后：材质往往不是模型直接给的，而是"面料类型"反推出来的父属性，
    // 反推时取 parentVidList 里的第一个，未必是资料里写的那个。资料写"100% 涤纶"就以资料为准。
    const material = alignMaterialAttribute(attributes, productRules, context.sourceText ?? '');
    if (material.corrected) attributes.splice(0, attributes.length, ...material.attributes);

    const saleAttributes = sanitizeSaleAttributes(
      Array.isArray(source.saleAttributes)
        ? (source.saleAttributes as Record<string, unknown>[])
        : [],
      saleRules,
    );

    const missing = new Set(
      (Array.isArray(source.missingFields) ? source.missingFields : [])
        .map((item) => String(item))
        .filter(Boolean),
    );
    reconcileMissingFields(missing, {
      productRules,
      attributes,
      defaultedFields: defaultedAttributeFields,
    });
    // Temu 现行规则：产地为中国时必须选到省份，否则发布任务会失败。
    if (this.origins.requiresChinaProvince(source))
      missing.add('productOriginProvince');

    // 妙手要求轮播图至少 5 张，少一张直接拒；这里提前记缺项，别等写入才失败。
    const galleryCount = Array.isArray(source.imgUrls)
      ? (source.imgUrls as string[]).filter(Boolean).length
      : 0;
    if (galleryCount > 0 && galleryCount < 5) missing.add('__galleryMin5');

    // SKU 契约：类目有销售属性时，规格名和 SKU 分类必须一起给全
    const skuContract = this.skus.ensureSkuContract(
      (source.skuMap ?? {}) as Record<string, unknown>,
      saleRules,
      Array.isArray(source.specOptions)
        ? (source.specOptions as string[])
        : [],
    );
    const normalizedSkuMap = this.skus.normalizeSkuMeasures(skuContract.skuMap);
    // 模板默认包装尺寸重量兜底：资料与模型都没给出尺寸重量时按模板值填，
    // 兜了哪些字段记进 defaultedFields，前台能区分"采集来的"和"模板兜的"。
    const packageDefaulted = this.skus.fillPackageDefaults(
      normalizedSkuMap,
      defaultPackage,
    );
    // 模型有时把已经填好的 SKU 字段也列进缺项（尤其长宽高），按实际值清一次，
    // 否则人工会被永远补不完的缺项卡住。
    for (const field of [...missing]) {
      const hit = field.match(/^skuMap\.(.+)\.([A-Za-z]+)$/);
      if (!hit) continue;
      const row = normalizedSkuMap[hit[1]] as Record<string, unknown> | undefined;
      const value = row?.[hit[2]];
      if (value !== undefined && value !== null && String(value).trim() !== '')
        missing.delete(field);
    }

    // 估算项：枚举属性"择最贴近值"、包装尺寸重量"按同类商品估值"。
    // 这类值不阻止写入，但必须留痕——只记真正落到输出里的，避免前台列一串没填的名字。
    const filledAttrNames = new Set(
      attributes
        .filter((attribute) => String(attribute.value ?? '').trim() !== '')
        .map((attribute) => String(attribute.name ?? '')),
    );
    const estimated: string[] = [];
    for (const raw of Array.isArray(source.estimatedFields)
      ? (source.estimatedFields as unknown[])
      : []) {
      const field = String(raw ?? '').trim();
      if (!field) continue;
      const name = field.replace(/^attributes\./, '');
      if (filledAttrNames.has(name)) {
        const canonical = `attributes.${name}`;
        if (!estimated.includes(canonical)) estimated.push(canonical);
        missing.delete(field);
        missing.delete(canonical);
        continue;
      }
      const hit = field.match(/^skuMap\.(.+)\.([A-Za-z]+)$/);
      if (!hit) continue;
      const row = normalizedSkuMap[hit[1]] as Record<string, unknown> | undefined;
      const value = row?.[hit[2]];
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        if (!estimated.includes(field)) estimated.push(field);
        missing.delete(field);
      }
    }

    const normalized: Record<string, unknown> = {
      ...source,
      cid: String(categoryId),
      attributes,
      skuMap: normalizedSkuMap,
      saleAttributes: skuContract.saleAttributes.length
        ? skuContract.saleAttributes
        : saleAttributes,
      missingFields: [...missing],
    };
    // 妙手把这几项做成必填，模型经常不给；按最保守的默认值补齐并如实记账，别假装是模型推出来的。
    const defaulted: string[] = [
      ...defaultedAttributeFields,
      ...skuContract.added,
      ...packageDefaulted,
    ];
    if (
      normalized.outerPackageShape === undefined ||
      normalized.outerPackageShape === null ||
      normalized.outerPackageShape === ''
    ) {
      normalized.outerPackageShape = 1; // 长方体
      defaulted.push('outerPackageShape');
    }
    if (
      normalized.outerPackageType === undefined ||
      normalized.outerPackageType === null ||
      normalized.outerPackageType === ''
    ) {
      normalized.outerPackageType = 0; // 硬包装
      defaulted.push('outerPackageType');
    }
    const imgUrls = Array.isArray(normalized.imgUrls)
      ? (normalized.imgUrls as string[])
      : [];
    const packageImages = Array.isArray(normalized.outerPackageImgUrls)
      ? (normalized.outerPackageImgUrls as string[])
      : [];
    if (!packageImages.length || imgUrls[0] !== packageImages[0]) {
      if (imgUrls.length) {
        normalized.outerPackageImgUrls = [imgUrls[0]];
        defaulted.push('outerPackageImgUrls');
      } else {
        missing.add('outerPackageImgUrls');
      }
    }
    if (!Array.isArray(normalized.goodsLayerDecorationReqs)) {
      normalized.goodsLayerDecorationReqs = [];
      defaulted.push('goodsLayerDecorationReqs');
    }
    if (
      normalized.isBasePlate === undefined ||
      normalized.isBasePlate === null ||
      normalized.isBasePlate === ''
    ) {
      normalized.isBasePlate = '0';
      defaulted.push('isBasePlate');
    }
    normalized.defaultedFields = [...new Set(defaulted)];
    normalized.missingFields = [...missing];
    normalized.estimatedFields = estimated;
    normalized.productOriginCountry = this.origins.normalizeCountry(
      normalized.productOriginCountry,
    );
    normalized.productOriginProvince = this.origins.resolveProvinceCode(
      originCountries,
      normalized.productOriginCountry,
      normalized.productOriginProvince,
    );
    if (shopTarget)
      normalized.collectBoxDetailShopList = [
        { shopId: shopTarget.shopId, site: shopTarget.site },
      ];
    return normalized;
  }
}
