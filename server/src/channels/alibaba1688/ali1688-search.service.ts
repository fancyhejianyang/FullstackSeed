import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Ali1688ClientService, Ali1688Credentials } from './ali1688-client.service';
import {
  ALI1688_APIS,
  ALI1688_CAPABILITIES,
  ALI1688_COUNTRIES,
  ALI1688_DEFAULT_COUNTRY,
  ALI1688_FILTERS,
  ALI1688_MAX_TOTAL,
} from './ali1688-endpoints';
import type { Ali1688Capability, Ali1688CountryCode } from './ali1688-endpoints';
import {
  Ali1688CategoryQueryDto,
  Ali1688CategorySearchDto,
  Ali1688ImageSearchDto,
  Ali1688ImageUploadDto,
  Ali1688KeywordSearchDto,
  Ali1688ProductDetailDto,
  Ali1688SellerSearchDto,
} from './dto/ali1688.dto';

/**
 * 内部统一的商品摘要。
 *
 * 刻意不把 1688 的原始字段直接吐给前端：以后接第二个货源渠道（比如搜款网）
 * 时只换 adapter，下游的列表页、比价、选品逻辑都不用动。
 */
export interface SourcingProductSummary {
  offerId: number;
  title: string;
  titleTrans: string | null;
  imageUrl: string | null;
  detailUrl: string;
  price: {
    /** 批发价 */
    price: number | null;
    promotionPrice: number | null;
    /** 代发价 */
    consignPrice: number | null;
    currency: string;
  };
  monthSold: number | null;
  repurchaseRate: number | null;
  minOrderQuantity: number | null;
  tradeScore: number | null;
  seller: {
    openId: string | null;
    medalLevel: number | null;
    serviceScore: number | null;
  };
  shippingTimeGuarantee: string | null;
  isOnePsale: boolean;
  isSelection: boolean;
  /** 保留原始响应，便于前端展示未归一化的字段 */
  raw: Record<string, unknown>;
}

export interface SourcingListResult {
  items: SourcingProductSummary[];
  page: number;
  pageSize: number;
  /** 平台未返回总数，这里给出「是否可能还有下一页」的判断依据 */
  hasMore: boolean;
  note?: string;
}

export interface Ali1688CategoryNode {
  categoryId: number;
  name: string;
  nameTrans: string | null;
  level: number | null;
  parentId: number | null;
}

const DEFAULT_PAGE_SIZE = 20;

@Injectable()
export class Ali1688SearchService {
  private readonly logger = new Logger(Ali1688SearchService.name);

  constructor(
    private readonly client: Ali1688ClientService,
    private readonly config: ConfigService,
  ) {}

  /** 能力矩阵：告诉前端哪些功能是官方接口、哪些是降级实现、哪些做不到 */
  getCapabilities(): { capabilities: Ali1688Capability[]; mock: boolean } {
    return { capabilities: ALI1688_CAPABILITIES, mock: this.client.isMockEnabled() };
  }

  /** 站点（语言市场）列表。平台没有该接口，由本地常量维护。 */
  getSites() {
    return {
      sites: ALI1688_COUNTRIES,
      defaultSite: ALI1688_DEFAULT_COUNTRY,
      note: '1688 跨境接口用 country 参数区分目标市场语言，不支持 zh；中文标题在 subject，译文在 subjectTrans',
    };
  }

  getFilters() {
    return { filters: ALI1688_FILTERS };
  }

  async searchByKeyword(dto: Ali1688KeywordSearchDto): Promise<SourcingListResult> {
    const page = dto.beginPage ?? 1;
    const pageSize = dto.pageSize ?? DEFAULT_PAGE_SIZE;

    const params: Record<string, string | number | undefined> = {
      keyword: dto.keyword,
      country: dto.country ?? ALI1688_DEFAULT_COUNTRY,
      beginPage: page,
      pageSize,
      categoryId: dto.categoryId,
      priceStart: dto.priceStart,
      priceEnd: dto.priceEnd,
    };

    const filter = this.normalizeFilter(dto.filter);
    if (filter) params.filter = filter;
    if (dto.sortField) {
      // 平台要求 sort 传 JSON 字符串，例如 {"price":"asc"}
      params.sort = JSON.stringify({ [dto.sortField]: dto.sortOrder ?? 'desc' });
    }

    const raw = await this.callList(ALI1688_APIS.keywordSearch, params);
    return this.toListResult(raw, page, pageSize);
  }

  async searchByImage(dto: Ali1688ImageSearchDto): Promise<SourcingListResult> {
    if (!dto.imageAddress && !dto.imageId) {
      throw new BadRequestException('imageAddress 与 imageId 至少提供一个');
    }
    const page = dto.beginPage ?? 1;
    const pageSize = dto.pageSize ?? DEFAULT_PAGE_SIZE;

    const params: Record<string, string | number | undefined> = {
      country: dto.country ?? ALI1688_DEFAULT_COUNTRY,
      beginPage: page,
      pageSize,
      categoryId: dto.categoryId,
      imageAddress: dto.imageAddress,
      imageId: dto.imageId,
    };

    const raw = await this.callList(ALI1688_APIS.imageSearch, params);
    const result = this.toListResult(raw, page, pageSize);
    if (dto.imageAddress && !this.isAlibabaCdn(dto.imageAddress)) {
      result.note =
        '当前图片不在 1688 图床（alicdn.com）上，图搜命中率可能偏低。建议先调用图片上传接口换取 imageId 再搜';
    }
    return result;
  }

  async getProductDetail(dto: Ali1688ProductDetailDto) {
    const raw = await this.client.call<Record<string, unknown>>(
      this.credentials(),
      ALI1688_APIS.productDetail,
      { offerId: dto.offerId, country: dto.country ?? ALI1688_DEFAULT_COUNTRY },
    );
    const summary = this.normalizeOffer(raw ?? {});
    return {
      ...summary,
      description: (raw?.description as string) ?? null,
      skuInfo: (raw?.skuInfo as unknown[]) ?? [],
      supplier: (raw?.supplierInfo as unknown) ?? null,
      raw,
    };
  }

  /** 类目列表：categoryId=0 取一级，传父 ID 取子级 */
  async listCategories(dto: Ali1688CategoryQueryDto) {
    const parentId = dto.categoryId ?? 0;
    const raw = await this.client.call<unknown>(this.credentials(), ALI1688_APIS.categoryGetById, {
      categoryId: parentId,
      country: dto.country ?? ALI1688_DEFAULT_COUNTRY,
    });

    const rows = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as { result?: unknown[] })?.result)
        ? ((raw as { result: unknown[] }).result)
        : [];

    return {
      parentId,
      items: rows.map((row) => this.normalizeCategory(row as Record<string, unknown>, parentId)),
      note:
        parentId === 0
          ? '这是一级类目。传入返回的 categoryId 可继续向下展开成类目树'
          : undefined,
    };
  }

  /**
   * 类目搜索（降级实现）。
   *
   * 跨境解决方案没有「按关键词搜类目」的接口，这里用关键词搜商品、
   * 再把结果里的类目聚合去重——所以结果受商品分布影响，
   * 冷门类目可能搜不到。这是能力边界，不是 bug。
   */
  async searchCategories(dto: Ali1688CategorySearchDto) {
    const result = await this.searchByKeyword({
      keyword: dto.keyword,
      country: dto.country,
      pageSize: 50,
      beginPage: 1,
    } as Ali1688KeywordSearchDto);

    const bucket = new Map<string, { categoryId: number; name: string; count: number }>();
    for (const item of result.items) {
      const raw = item.raw as { categoryId?: number | string; categoryName?: string; bizCategoryId?: string };
      const id = Number(raw?.categoryId ?? raw?.bizCategoryId ?? 0);
      if (!id) continue;
      const name = raw?.categoryName ?? '未知类目';
      const existing = bucket.get(String(id));
      if (existing) existing.count += 1;
      else bucket.set(String(id), { categoryId: id, name, count: 1 });
    }

    return {
      items: [...bucket.values()].sort((a, b) => b.count - a.count),
      degraded: true,
      note: '类目搜索为降级实现：由商品搜索结果的类目聚合而来，不代表完整类目库。需要精确类目树请用类目列表逐层展开',
    };
  }

  /** 店铺搜索：按 sellerOpenId 拉该店铺在售商品 */
  async searchBySeller(dto: Ali1688SellerSearchDto): Promise<SourcingListResult> {
    const page = dto.beginPage ?? 1;
    const pageSize = dto.pageSize ?? DEFAULT_PAGE_SIZE;
    const raw = await this.callList(ALI1688_APIS.sellerOfferList, {
      sellerOpenId: dto.sellerOpenId,
      country: dto.country ?? ALI1688_DEFAULT_COUNTRY,
      beginPage: page,
      pageSize,
    });
    const result = this.toListResult(raw, page, pageSize);
    result.note = 'sellerOpenId 需从商品详情结果中获取，不支持按店铺名称模糊搜索';
    return result;
  }

  async uploadImage(dto: Ali1688ImageUploadDto) {
    const base64 = dto.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    if (base64.length < 32) {
      throw new BadRequestException('imageBase64 内容不合法');
    }
    const raw = await this.client.call<{ imageId?: string }>(
      this.credentials(),
      ALI1688_APIS.imageUpload,
      { uploadImageParam: JSON.stringify({ imageBase64: base64 }) },
    );
    const imageId = String(raw?.imageId ?? '');
    return {
      imageId,
      usable: imageId !== '' && imageId !== '0',
      note:
        imageId === '' || imageId === '0'
          ? '未拿到有效 imageId。该接口对 1688 站外图片支持不稳定，建议直接用图片地址走图搜'
          : undefined,
    };
  }

  // ---------- 内部工具 ----------

  private async callList(
    api: (typeof ALI1688_APIS)[keyof typeof ALI1688_APIS],
    params: Record<string, string | number | undefined>,
  ): Promise<unknown> {
    try {
      return await this.client.call<unknown>(this.credentials(), api, params);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 权限/资质类错误直接翻译成可操作提示，避免使用者误以为是代码问题
      if (/permission|no right|无权限|unauthorized|access_token/i.test(message)) {
        throw new ServiceUnavailableException(
          `1688 接口无调用权限：${message}。请在 1688 开放平台订购「跨境ERP/独立站SaaS」或「跨境分销」解决方案并完成企业资质审核`,
        );
      }
      throw error;
    }
  }

  private toListResult(raw: unknown, page: number, pageSize: number): SourcingListResult {
    const rows = this.extractRows(raw);
    const items = rows.map((row) => this.normalizeOffer(row));
    return {
      items,
      page,
      pageSize,
      hasMore: rows.length >= pageSize && page * pageSize < ALI1688_MAX_TOTAL,
      note:
        page * pageSize >= ALI1688_MAX_TOTAL
          ? `平台单次查询最多返回 ${ALI1688_MAX_TOTAL} 条，超出部分请改用更细的筛选条件`
          : undefined,
    };
  }

  /** 搜索类接口的数据可能直接是数组，也可能包在 result / data / products 里 */
  private extractRows(raw: unknown): Record<string, unknown>[] {
    if (Array.isArray(raw)) return raw as Record<string, unknown>[];
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      for (const key of ['result', 'data', 'products', 'offerList', 'items']) {
        if (Array.isArray(obj[key])) return obj[key] as Record<string, unknown>[];
      }
    }
    return [];
  }

  private normalizeOffer(raw: Record<string, unknown>): SourcingProductSummary {
    const priceInfo = (raw.priceInfo ?? {}) as Record<string, unknown>;
    const sellerData = (raw.sellerDataInfo ?? {}) as Record<string, unknown>;
    const shipping = (raw.productSimpleShippingInfo ?? {}) as Record<string, unknown>;

    const offerId = Number(raw.offerId ?? raw.id ?? 0);
    const imageUrl = this.normalizeImageUrl(
      (raw.imageUrl ?? raw.mainImage ?? raw.picUrl) as string | undefined,
    );

    return {
      offerId,
      title: String(raw.subject ?? raw.title ?? ''),
      titleTrans: (raw.subjectTrans as string) ?? null,
      imageUrl,
      detailUrl:
        (raw.promotionURL as string) ??
        (raw.detailUrl as string) ??
        `https://detail.1688.com/offer/${offerId}.html`,
      price: {
        price: this.toNumber(priceInfo.price ?? raw.price),
        promotionPrice: this.toNumber(priceInfo.promotionPrice),
        consignPrice: this.toNumber(priceInfo.consignPrice),
        currency: 'CNY',
      },
      monthSold: this.toNumber(raw.monthSold),
      repurchaseRate: this.toRate(raw.repurchaseRate),
      minOrderQuantity: this.toNumber(raw.minOrderQuantity),
      tradeScore: this.toNumber(raw.tradeScore),
      seller: {
        openId: (raw.sellerOpenId as string) ?? null,
        medalLevel: this.toNumber(sellerData.tradeMedalLevel),
        serviceScore: this.toNumber(sellerData.compositeServiceScore),
      },
      shippingTimeGuarantee:
        (shipping.shippingTimeGuarantee as string) ??
        (raw.shippingTimeGuarantee as string) ??
        null,
      isOnePsale: Boolean(raw.isOnePsale),
      isSelection: Boolean(raw.isSelect),
      raw,
    };
  }

  private normalizeCategory(
    raw: Record<string, unknown>,
    parentId: number,
  ): Ali1688CategoryNode {
    return {
      categoryId: Number(raw.categoryId ?? raw.id ?? 0),
      name: String(raw.categoryName ?? raw.name ?? ''),
      nameTrans: (raw.categoryNameTrans as string) ?? (raw.nameTrans as string) ?? null,
      level: this.toNumber(raw.level),
      parentId: this.toNumber(raw.parentId) ?? parentId,
    };
  }

  /** 1688 常返回 //cbu01.alicdn.com/... 这种协议相对地址 */
  private normalizeImageUrl(url: string | undefined): string | null {
    if (!url) return null;
    if (url.startsWith('//')) return `https:${url}`;
    return url;
  }

  private isAlibabaCdn(url: string): boolean {
    return /(^|\/\/)([a-z0-9-]+\.)*alicdn\.com\//i.test(url);
  }

  private toNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }

  /** 复购率可能是 0.35，也可能是 "35%"，统一成 0~1 的小数 */
  private toRate(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'string' && value.endsWith('%')) {
      const num = Number(value.slice(0, -1));
      return Number.isFinite(num) ? num / 100 : null;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) return null;
    return num > 1 ? num / 100 : num;
  }

  private normalizeFilter(filter?: string | string[]): string | undefined {
    if (!filter) return undefined;
    const list = Array.isArray(filter) ? filter : filter.split(',');
    const cleaned = list.map((item) => item.trim()).filter(Boolean);
    return cleaned.length ? cleaned.join(',') : undefined;
  }

  /**
   * 凭据按「单店铺自用」设计，直接读环境变量。
   * 将来支持多店铺时改成从 channel_shops 表按 shopId 取，调用方不用变。
   *
   * mock 模式下不强校验：mock 的意义就是「没有凭据也能把页面和流程跑通」，
   * 这里如果先抛错，mock 分支永远走不到。
   */
  private credentials(): Ali1688Credentials {
    const appKey = this.config.get<string>('ALI1688_APP_KEY') ?? '';
    const appSecret = this.config.get<string>('ALI1688_APP_SECRET') ?? '';
    const accessToken = this.config.get<string>('ALI1688_ACCESS_TOKEN') ?? '';

    if (!appKey || !appSecret) {
      if (this.client.isMockEnabled()) {
        return { appKey: 'mock-app-key', appSecret: 'mock-app-secret', accessToken: 'mock-token' };
      }
      throw new ServiceUnavailableException(
        '1688 凭据未配置：请在 .env 设置 ALI1688_APP_KEY / ALI1688_APP_SECRET，或在没有凭据时设置 ALI1688_MOCK=true 先用假数据联调',
      );
    }
    if (!accessToken && !this.client.isMockEnabled()) {
      this.logger.warn('ALI1688_ACCESS_TOKEN 为空，需要授权的接口会返回未授权');
    }
    return { appKey, appSecret, accessToken };
  }
}
