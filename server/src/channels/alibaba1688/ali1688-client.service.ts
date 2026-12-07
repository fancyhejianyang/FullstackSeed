import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALI1688_APIS, Ali1688ApiName, Ali1688CountryCode } from './ali1688-endpoints';
import { Ali1688Params, buildSignedAli1688Request } from './ali1688-sign';
import { waitForUpstreamSlot } from '../../common/runtime/upstream-throttle';

/**
 * 1688 网关响应。
 *
 * 平台结构不统一，实测存在三种形态：
 * 1. { result: { success: true, code: '200', result: [...] } }  —— 大多数搜索接口
 * 2. { result: { success: false, code: '...', message: '...' } } —— 业务失败
 * 3. { error_code: '...', error_message: '...' }                —— 网关级失败（签名/权限）
 * 所以解析需要三层兼容，不能只看 HTTP 状态码。
 */
export interface Ali1688Envelope {
  result?: unknown;
  error_code?: string | number;
  errorCode?: string | number;
  error_message?: string;
  errorMessage?: string;
  [key: string]: unknown;
}

export interface Ali1688Credentials {
  appKey: string;
  appSecret: string;
  accessToken: string;
}

export class Ali1688ApiError extends Error {
  constructor(
    readonly api: string,
    readonly code: string | number | undefined,
    readonly detail: string,
  ) {
    super(`1688 接口 ${api} 调用失败：${detail}${code === undefined ? '' : `（code=${code}）`}`);
    this.name = 'Ali1688ApiError';
  }

  /**
   * 这些错误不是「重试能解决」的，而是配置问题，必须把提示语说清楚，
   * 否则使用者会一直以为是网络抖动。
   */
  get isPermissionError(): boolean {
    const text = `${this.code ?? ''}${this.detail}`.toLowerCase();
    return (
      text.includes('permission') ||
      text.includes('no right') ||
      text.includes('unauthorized') ||
      text.includes('access_token') ||
      text.includes('signature') ||
      text.includes('无权限') ||
      text.includes('未授权')
    );
  }
}

export interface Ali1688CallOptions {
  timeoutMs?: number;
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRIES = 2;
/** 1688 按应用限流，排队 + 最小间隔比并发更安全；ALI1688_MIN_INTERVAL_MS=0 可关闭 */
const MIN_INTERVAL_MS = 250;

@Injectable()
export class Ali1688ClientService {
  private readonly logger = new Logger(Ali1688ClientService.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * 统一出口：所有 1688 调用都走这里，业务代码不要直接 fetch。
   * 返回的是已经剥掉外壳的业务数据（envelope.result）。
   */
  async call<T = unknown>(
    credentials: Ali1688Credentials,
    apiName: Ali1688ApiName,
    params: Ali1688Params = {},
    options: Ali1688CallOptions = {},
  ): Promise<T> {
    if (this.isMockEnabled()) {
      this.logger.warn(`ALI1688_MOCK 已开启，${apiName} 返回本地假数据，未发起真实请求`);
      return this.mockResult<T>(apiName, params);
    }

    const signed = buildSignedAli1688Request({
      apiName,
      appKey: credentials.appKey,
      appSecret: credentials.appSecret,
      params: { ...params, access_token: credentials.accessToken },
    });

    const body = await this.postWithRetry(
      signed.url,
      signed.form,
      apiName,
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      options.retries ?? DEFAULT_RETRIES,
    );

    return this.unwrap<T>(apiName, body);
  }

  /**
   * 网关级错误优先于业务级错误：签名错、权限不足都发生在这一层，
   * 而且返回体里没有 result，硬取会得到 undefined 从而掩盖真实原因。
   */
  private unwrap<T>(apiName: string, body: Ali1688Envelope): T {
    const gatewayCode = body.error_code ?? body.errorCode;
    const gatewayMessage = body.error_message ?? body.errorMessage;
    if (gatewayCode !== undefined || gatewayMessage) {
      throw new Ali1688ApiError(apiName, gatewayCode, String(gatewayMessage ?? '网关返回错误'));
    }

    const result = body.result as Record<string, unknown> | undefined;
    if (result && typeof result === 'object' && result.success === false) {
      const code = result.code as string | number | undefined;
      const message = (result.message ?? result.errorMessage ?? '业务返回失败') as string;
      throw new Ali1688ApiError(apiName, code, String(message));
    }

    // 搜索类接口把数据又套了一层 result.result，这里统一剥开
    if (result && typeof result === 'object' && 'result' in result) {
      return result.result as T;
    }
    return result as T;
  }

  /**
   * 按应用排队 + 最小间隔。以前是进程内串行链，多实例下各排各的，加起来照样超；
   * 现在走运行态存储发号，配了 REDIS_URL 后跨实例共享，排号失败照常发（重试兜底）。
   */
  private async throttle(): Promise<void> {
    const interval = Number(
      this.config.get('ALI1688_MIN_INTERVAL_MS') ?? MIN_INTERVAL_MS,
    );
    if (!(interval > 0)) return;
    try {
      await waitForUpstreamSlot('ali1688', interval);
    } catch (error) {
      this.logger.warn(
        `1688 调用排队失败，直接发出：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async postWithRetry(
    url: string,
    form: Record<string, string>,
    apiName: string,
    timeoutMs: number,
    retries: number,
  ): Promise<Ali1688Envelope> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      await this.throttle();
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: new URLSearchParams(form).toString(),
          signal: AbortSignal.timeout(timeoutMs),
        });

        const text = await response.text();
        // 429（限流，请求未执行）和 5xx（网关侧失败）重试安全；4xx 是参数问题，重试没意义
        if ((response.status === 429 || response.status >= 500) && attempt < retries) {
          lastError = new Error(`1688 网关返回 HTTP ${response.status}`);
          await this.backoff(attempt);
          continue;
        }
        if (!response.ok) {
          throw new Ali1688ApiError(apiName, response.status, `HTTP ${response.status} ${text.slice(0, 200)}`);
        }
        try {
          return JSON.parse(text) as Ali1688Envelope;
        } catch {
          throw new Ali1688ApiError(apiName, undefined, `响应不是合法 JSON：${text.slice(0, 200)}`);
        }
      } catch (error) {
        if (error instanceof Ali1688ApiError) throw error;
        lastError = error;
        if (attempt < retries) {
          await this.backoff(attempt);
          continue;
        }
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Ali1688ApiError(apiName, undefined, `网络请求失败：${message}`);
  }

  private backoff(attempt: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
  }

  public isMockEnabled(): boolean {
    return String(this.config.get<string>('ALI1688_MOCK') ?? '').toLowerCase() === 'true';
  }

  /**
   * 本地假数据：没有 appKey 之前也要能把前端和流程跑通。
   * 字段刻意做成和真实响应一致（offerId / subject / subjectTrans / priceInfo），
   * 这样切真实接口时前端不用改。
   */
  private mockResult<T>(apiName: Ali1688ApiName, params: Ali1688Params): T {
    const country = String(params.country ?? 'en');
    const pageSize = Math.min(Number(params.pageSize ?? 20) || 20, 20);

    const makeOffer = (index: number) => ({
      offerId: 683381849222 + index,
      subject: `【Mock】跨境热销示例商品 ${index + 1} 号`,
      subjectTrans: `[Mock] Cross-border sample product No.${index + 1}`,
      imageUrl: `https://cbu01.alicdn.com/img/ibank/mock-${index + 1}.jpg`,
      promotionURL: `https://detail.1688.com/offer/${683381849222 + index}.html`,
      // 类目字段用于验证「类目搜索」的聚合降级逻辑，真实响应里同样有
      categoryId: 11 + (index % 4),
      categoryName: ['女装', '数码', '家居', '宠物用品'][index % 4],
      priceInfo: {
        price: (12.5 + index * 3.2).toFixed(2),
        promotionPrice: (10.9 + index * 3.0).toFixed(2),
        consignPrice: (11.5 + index * 3.1).toFixed(2),
      },
      monthSold: 1200 - index * 37,
      repurchaseRate: `0.${35 - index}`,
      minOrderQuantity: 1 + index,
      tradeScore: 4.6,
      sellerOpenId: `mock-seller-${100 + index}`,
      sellerDataInfo: {
        tradeMedalLevel: 5 - (index % 3),
        compositeServiceScore: 4.8,
      },
      productSimpleShippingInfo: { shippingTimeGuarantee: index % 2 === 0 ? '24h' : '48h' },
      isOnePsale: index % 2 === 0,
      isSelect: index === 1,
      country,
    });

    // 注意：mock 返回的必须是「unwrap 之后的内层数据」。
    // 真实链路里 client.call 会把 { result: {...} } 外壳剥掉，
    // mock 若保留外壳，调用方拿到的结构就和真实环境不一致（详情页会全是空值）。
    if (apiName === ALI1688_APIS.categoryGetById) {
      const parentId = Number(params.categoryId ?? 0);
      return [
        { categoryId: parentId === 0 ? 1 : parentId * 10 + 1, categoryName: '女装 / Women Clothing', categoryNameTrans: 'Women Clothing', level: parentId === 0 ? 1 : 2, parentId },
        { categoryId: parentId === 0 ? 2 : parentId * 10 + 2, categoryName: '数码 / Consumer Electronics', categoryNameTrans: 'Consumer Electronics', level: parentId === 0 ? 1 : 2, parentId },
        { categoryId: parentId === 0 ? 3 : parentId * 10 + 3, categoryName: '家居 / Home & Garden', categoryNameTrans: 'Home & Garden', level: parentId === 0 ? 1 : 2, parentId },
      ] as T;
    }

    if (apiName === ALI1688_APIS.productDetail) {
      const offerId = Number(params.offerId ?? 683381849222);
      return {
        ...makeOffer(0),
        offerId,
        description: '【Mock 数据】商品详情长描述，未连接真实 1688 接口。',
        skuInfo: [
          { skuId: 1, specAttrs: '黑色 / M', price: '12.50', amountOnSale: 999 },
          { skuId: 2, specAttrs: '白色 / L', price: '13.50', amountOnSale: 888 },
        ],
        supplierInfo: {
          companyName: '【Mock】示例工厂',
          sellerOpenId: 'mock-seller-100',
          isFactory: true,
          tpMember: true,
          location: '浙江 义乌',
        },
      } as T;
    }

    if (apiName === ALI1688_APIS.imageUpload) {
      // mock 返回有效 imageId，让「上传 → 图搜」链路能完整走通；
      // 真实环境上传失败时平台返回 '0'，此时 usable=false。
      return { imageId: 'mock-image-1', note: 'Mock 模式未真实上传' } as T;
    }

    // 所有列表类接口共用一套结构
    return Array.from({ length: Math.min(pageSize, 6) }, (_, index) => makeOffer(index)) as T;
  }
}
