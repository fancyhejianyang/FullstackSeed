import { createHmac } from 'node:crypto';
import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MIAOSHOU_BASE_URL } from './miaoshou-endpoints';
import { waitForUpstreamSlot, inspectUpstreamThrottle } from '../../common/runtime/upstream-throttle';
import { isRateLimited, retryAfterMs } from './temu/miaoshou-request';

/**
 * 上游失败分类。
 *
 * 分出来是为了让上层能区别对待：限流可以退避重试，授权失效重试多少次都没用，
 * 网络超时按可恢复处理。调用方读 `code`，不要去 match 中文错误文本。
 */
export type UpstreamErrorKind =
  | 'UPSTREAM_AUTH'
  | 'UPSTREAM_RATE_LIMIT'
  | 'UPSTREAM_NETWORK'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_INVALID_RESPONSE'
  | 'UPSTREAM_ERROR';

const AUTH_PATTERN = /(授权|签名|appkey|app key|access.?token|未登录|invalid.?sign)/i;
const RATE_LIMIT_PATTERN = /(频率超限|调用过于频繁|too many request|rate limit)/i;

@Injectable()
export class MiaoshouClientService {
  private readonly logger = new Logger(MiaoshouClientService.name);
  constructor(private readonly config: ConfigService) {}
  isConfigured() { return Boolean(this.config.get('MIAOSHOU_APP_KEY') && this.config.get('MIAOSHOU_APP_SECRET')); }

  /** 妙手排队的最小间隔；0 表示关闭排队（直接发，靠 429 退避兜底） */
  minIntervalMs(): number {
    const value = Number(this.config.get('MIAOSHOU_MIN_INTERVAL_MS') ?? 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /**
   * 排队现状：前端用它显示「前面还有几个、约等几秒」。
   *
   * 多人共用一套妙手凭证时，写入是全局串行的，用户看不到排队就会以为卡死并反复点击，
   * 反而让队列更长。这里只读不占号，查询本身不会让后面的人多等。
   */
  async queueSnapshot() {
    const intervalMs = this.minIntervalMs();
    const snapshot = await inspectUpstreamThrottle('miaoshou', intervalMs).catch(() => ({
      intervalMs,
      nextAt: 0,
      waitMs: 0,
      queueAhead: 0,
    }));
    return { ...snapshot, configured: this.isConfigured() };
  }

  /**
   * 调妙手接口。限流（429）在**这里**统一重试，调用方不需要各自包一层。
   *
   * 之前只有发布链路用了 `postWithRateLimitRetry`，类目规则、item-options、店铺列表这些
   * 直接调用 `post` 的地方一旦撞上限流就把 429 抛给用户——实测两个类目规则并发，第二个就报频率超限。
   * 只在 429 上重试：它代表请求**没有**被执行，重试安全；超时不能重试，否则可能重复建品。
   */
  async post<T = unknown>(path: string, payload: Record<string, unknown> = {}): Promise<T> {
    const maxRetries = Number(this.config.get('MIAOSHOU_MAX_RETRIES') ?? 2);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.postOnce<T>(path, payload);
      } catch (error) {
        if (!isRateLimited(error) || attempt >= maxRetries) throw error;
        const wait = retryAfterMs(error) + Math.floor(Math.random() * 250);
        this.logger.warn(
          `妙手限流，${wait}ms 后重试（第 ${attempt + 1}/${maxRetries} 次）path=${path}`,
        );
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }

  private async postOnce<T = unknown>(path: string, payload: Record<string, unknown> = {}): Promise<T> {
    const key = this.config.get<string>('MIAOSHOU_APP_KEY');
    const secret = this.config.get<string>('MIAOSHOU_APP_SECRET');
    if (!key || !secret) throw new ServiceUnavailableException('妙手 API 凭证未配置');
    // 妙手按账号限流（约 1 次/秒）。进程内限流在多实例下等于没限，
    // 这里走运行态存储排队；`MIAOSHOU_MIN_INTERVAL_MS=0` 可关闭。
    // 排号失败不能拖垮业务：宁可照常发（最坏撞一次 429 由退避重试兜住）。
    const minInterval = this.minIntervalMs();
    if (minInterval > 0) {
      try {
        await waitForUpstreamSlot('miaoshou', minInterval);
      } catch (error) {
        this.logger.warn(
          `妙手调用排队失败，直接发出：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHmac('sha256', secret).update(`${secret}${path}${timestamp}${key}${body}${secret}`).digest('hex');
    let response: Response;
    try {
      response = await fetch(`${MIAOSHOU_BASE_URL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-key': key, 'x-timestamp': timestamp, 'x-sign': sign }, body, signal: AbortSignal.timeout(20000) });
    } catch (error) {
      const name = (error as { name?: unknown } | null)?.name;
      const timedOut = name === 'TimeoutError' || name === 'AbortError';
      this.logger.warn(
        `妙手接口${timedOut ? '超时' : '网络失败'} path=${path}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      if (timedOut) {
        throw new GatewayTimeoutException({
          message: '妙手 API 响应超时，请稍后重试',
          code: 'UPSTREAM_TIMEOUT' satisfies UpstreamErrorKind,
        });
      }
      throw new BadGatewayException({
        message: '妙手 API 暂时不可用',
        code: 'UPSTREAM_NETWORK' satisfies UpstreamErrorKind,
      });
    }
    let data: Record<string, unknown>;
    try { data = await response.json() as Record<string, unknown>; }
    catch {
      throw new BadGatewayException({
        message: `妙手 API 返回无效 JSON（HTTP ${response.status}）`,
        code: 'UPSTREAM_INVALID_RESPONSE' satisfies UpstreamErrorKind,
      });
    }
    if (!response.ok || data.result === 'fail' || (data.code && data.code !== 'success')) {
      throw this.failure(path, response, data);
    }
    return data as T;
  }

  /** 把妙手/网关的失败响应折成可判别的异常，避免上层靠中文文本猜 */
  private failure(path: string, response: Response, data: Record<string, unknown>): HttpException {
    const upstreamStatus = response.status;
    const upstreamCode = String(data.code ?? upstreamStatus);
    const message = String(data.message ?? '') || `妙手 API 调用失败（HTTP ${upstreamStatus}）`;
    this.logger.warn(`妙手接口返回错误 path=${path} code=${upstreamCode} http=${upstreamStatus}`);

    if (upstreamStatus === HttpStatus.TOO_MANY_REQUESTS || RATE_LIMIT_PATTERN.test(message)) {
      const retryAfterMs = this.retryAfterMs(response);
      return new HttpException(
        {
          message: '妙手接口调用频率超限，请稍后重试',
          code: 'UPSTREAM_RATE_LIMIT' satisfies UpstreamErrorKind,
          retryAfterMs,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 注意：这里不能用 401，否则前端会把「妙手授权失效」当成自己的登录过期并清 token
    if (upstreamStatus === HttpStatus.UNAUTHORIZED || upstreamStatus === HttpStatus.FORBIDDEN || AUTH_PATTERN.test(message)) {
      return new BadGatewayException({
        message: `妙手授权失败：${message}`,
        code: 'UPSTREAM_AUTH' satisfies UpstreamErrorKind,
      });
    }

    return new BadGatewayException({
      message,
      code: 'UPSTREAM_ERROR' satisfies UpstreamErrorKind,
      upstreamCode,
    });
  }

  private retryAfterMs(response: Response): number {
    const header = response.headers?.get?.('retry-after');
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 60) * 1000;
    return 1200;
  }
}
