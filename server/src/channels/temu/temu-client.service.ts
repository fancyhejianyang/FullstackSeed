import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelRegion, resolveTemuHost, TEMU_ROUTER_PATH } from '../channels.constants';
import { buildSignedTemuParams, TemuParams } from './temu-sign';
import { waitForUpstreamSlot } from '../../common/runtime/upstream-throttle';

/**
 * Temu 响应统一信封。
 * 注意：HTTP 200 不代表成功，必须看 success 字段。
 */
export interface TemuResponse<T = unknown> {
  success?: boolean;
  errorCode?: number | string;
  errorMsg?: string;
  result?: T;
  [key: string]: unknown;
}

export interface TemuCredentials {
  appKey: string;
  appSecret: string;
  accessToken: string;
  region: ChannelRegion;
}

export class TemuApiError extends Error {
  constructor(
    readonly method: string,
    readonly errorCode: number | string | undefined,
    readonly errorMsg: string,
    readonly host: string,
  ) {
    super(
      `Temu 接口 ${method} 调用失败：${errorMsg || '未知错误'}${
        errorCode === undefined ? '' : `（errorCode=${errorCode}）`
      }`,
    );
    this.name = 'TemuApiError';
  }
}

export interface TemuCallOptions {
  /** 单次请求超时，默认 20 秒 */
  timeoutMs?: number;
  /** 失败重试次数（仅网络异常与 5xx），默认 2 次 */
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRIES = 2;
/** 同一个 host 的最小调用间隔，避免触发平台限流；TEMU_MIN_INTERVAL_MS=0 可关闭 */
const MIN_INTERVAL_MS = 200;

@Injectable()
export class TemuClientService {
  private readonly logger = new Logger(TemuClientService.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * 统一入口：所有 Temu 接口都是 POST 到同一个 router，靠 type 区分。
   */
  async call<T = unknown>(
    credentials: TemuCredentials,
    method: string,
    request: TemuParams = {},
    options: TemuCallOptions = {},
  ): Promise<TemuResponse<T>> {
    if (this.isMockEnabled()) {
      this.logger.warn(`TEMU_MOCK 已开启，${method} 返回本地假数据，未发起真实请求`);
      return this.mockResponse<T>(method, request);
    }

    const host = resolveTemuHost(credentials.region);
    const body = buildSignedTemuParams({
      type: method,
      appKey: credentials.appKey,
      appSecret: credentials.appSecret,
      accessToken: credentials.accessToken,
      request,
    });

    const response = await this.postWithRetry<T>(
      host,
      body,
      method,
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      options.retries ?? DEFAULT_RETRIES,
    );

    if (response.success === false) {
      throw new TemuApiError(method, response.errorCode, response.errorMsg ?? '', host);
    }
    return response;
  }

  /**
   * 按 host 排队 + 最小间隔，避免同一时刻并发打满平台限流。
   *
   * 以前是进程内的串行链：多实例下各排各的，加起来照样超。现在走运行态存储发号，
   * 配了 REDIS_URL 后跨实例共享；排号失败就照常发（限流由重试兜住）。
   */
  private async throttle(host: string): Promise<void> {
    const interval = Number(this.config.get('TEMU_MIN_INTERVAL_MS') ?? MIN_INTERVAL_MS);
    if (!(interval > 0)) return;
    try {
      await waitForUpstreamSlot(`temu:${host}`, interval);
    } catch (error) {
      this.logger.warn(
        `Temu 调用排队失败，直接发出：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async postWithRetry<T>(
    host: string,
    body: TemuParams,
    method: string,
    timeoutMs: number,
    retries: number,
  ): Promise<TemuResponse<T>> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      await this.throttle(host);
      try {
        const response = await fetch(`${host}${TEMU_ROUTER_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json;charset=UTF-8' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });

        const text = await response.text();
        // 429 和 5xx 都可以重试：429 表示请求未被执行，5xx 是网关侧失败，两者都没有副作用
        if ((response.status === 429 || response.status >= 500) && attempt < retries) {
          lastError = new Error(`Temu 网关返回 HTTP ${response.status}`);
          await this.backoff(attempt);
          continue;
        }
        if (!response.ok) {
          throw new TemuApiError(method, response.status, `HTTP ${response.status} ${text.slice(0, 200)}`, host);
        }
        try {
          return JSON.parse(text) as TemuResponse<T>;
        } catch {
          throw new TemuApiError(method, undefined, `响应不是合法 JSON：${text.slice(0, 200)}`, host);
        }
      } catch (error) {
        if (error instanceof TemuApiError) throw error;
        lastError = error;
        if (attempt < retries) {
          await this.backoff(attempt);
          continue;
        }
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new TemuApiError(method, undefined, `网络请求失败：${message}`, host);
  }

  private backoff(attempt: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
  }

  private isMockEnabled(): boolean {
    return String(this.config.get<string>('TEMU_MOCK') ?? '').toLowerCase() === 'true';
  }

  /**
   * 本地假数据：在拿到 app_key / access_token 之前，让前端与流程先跑通。
   */
  private mockResponse<T>(method: string, request: TemuParams): TemuResponse<T> {
    if (method === 'bg.order.list.v2.get') {
      const pageSize = Number(request.pageSize ?? 1);
      return {
        success: true,
        result: {
          pageItems: Array.from({ length: Math.min(pageSize, 3) }, (_, index) => ({
            parentOrderSn: `PO-MOCK-${1000 + index}`,
            parentOrderStatus: 'PENDING_SHIP',
            createTime: Math.floor(Date.now() / 1000) - index * 3600,
            itemList: [
              {
                orderSn: `MOCK-${2000 + index}`,
                goodsId: 601099548666279 + index,
                goodsName: '【Mock 数据】示例商品 · 未连接真实店铺',
                skuId: 17592352673534 + index,
                quantity: 1,
                goodsPrice: 1299,
              },
            ],
          })),
          totalItemNum: 3,
        },
      } as TemuResponse<T>;
    }
    return {
      success: true,
      result: { mock: true, method, note: 'TEMU_MOCK 模式下无真实数据' },
    } as TemuResponse<T>;
  }
}
