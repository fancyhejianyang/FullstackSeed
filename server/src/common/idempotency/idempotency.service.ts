import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IdempotencyRecord } from './entities/idempotency-record.entity';

export interface IdempotentRunOptions<T> {
  scope: string;
  key: string;
  userId: number;
  requestHash: string;
  ttlSeconds?: number;
  execute: () => Promise<T>;
}

/** 幂等键格式：可控字符集，长度限制避免把键当自由文本塞进索引 */
const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * pending 记录超过这个时长视为「上次执行已中断」（进程重启、请求被砍），允许接管重跑，
 * 否则用户会因为一条永远不结束的 pending 记录被永久锁死。
 */
const PENDING_STALE_MS = 90_000;

const DEFAULT_TTL_SECONDS = 600;

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);
  private lastPurgeAt = 0;

  constructor(
    @InjectRepository(IdempotencyRecord)
    private readonly records: Repository<IdempotencyRecord>,
  ) {}

  /**
   * 执行一次带幂等的写操作。
   * - 首次：执行并把结果落库；
   * - 重复且已成功：直接返回上次结果，不重复调用下游；
   * - 重复且仍在执行：409，让前端稍后重试；
   * - 重复但上次失败：允许重跑（失败不缓存）。
   */
  async run<T>(
    options: IdempotentRunOptions<T>,
  ): Promise<{ value: T; replayed: boolean }> {
    const key = this.assertKey(options.key);
    const ttlSeconds =
      Number.isFinite(options.ttlSeconds) && Number(options.ttlSeconds) > 0
        ? Math.min(Number(options.ttlSeconds), 86_400)
        : DEFAULT_TTL_SECONDS;

    const claimed = await this.claim(
      { ...options, key },
      ttlSeconds,
    );
    if (!claimed.claimed) {
      return { value: claimed.value as T, replayed: true };
    }
    return {
      value: await this.executeAndRecord(claimed.id, options.execute),
      replayed: false,
    };
  }

  /**
   * 抢占执行权。返回 { claimed: true } 表示可以执行，false 表示复用已有结果。
   */
  private async claim<T>(
    options: IdempotentRunOptions<T> & { key: string },
    ttlSeconds: number,
  ): Promise<{ claimed: true; id: number } | { claimed: false; value: T }> {
    const now = Date.now();
    const expiresAt = new Date(now + ttlSeconds * 1000);
    const userId = Number(options.userId) || 0;

    try {
      const inserted = await this.records.insert({
        userId,
        scope: options.scope,
        idemKey: options.key,
        requestHash: options.requestHash,
        status: 'pending',
        httpStatus: 0,
        responseBody: null,
        errorMessage: null,
        expiresAt,
      });
      this.purgeExpired();
      return { claimed: true, id: Number(inserted.identifiers[0]?.id ?? 0) };
    } catch (error) {
      if (!this.isDuplicate(error)) throw error;
    }

    const existing = await this.records.findOne({
      where: { userId, scope: options.scope, idemKey: options.key },
    });
    // 极端并发下记录可能刚好被清理掉，重试一次抢占
    if (!existing) {
      const retried = await this.records.insert({
        userId,
        scope: options.scope,
        idemKey: options.key,
        requestHash: options.requestHash,
        status: 'pending',
        httpStatus: 0,
        responseBody: null,
        errorMessage: null,
        expiresAt,
      });
      return { claimed: true, id: Number(retried.identifiers[0]?.id ?? 0) };
    }

    if (existing.requestHash !== options.requestHash) {
      throw new ConflictException(
        '该幂等键已用于另一次不同的请求；请为新请求生成新的幂等键',
      );
    }

    const expired = existing.expiresAt.getTime() <= now;
    const stalePending =
      existing.status === 'pending' &&
      now - new Date(existing.createdAt).getTime() > PENDING_STALE_MS;

    if (existing.status === 'success' && !expired) {
      return { claimed: false, value: existing.responseBody as T };
    }

    if (existing.status === 'pending' && !expired && !stalePending) {
      throw new ConflictException('同一请求正在处理中，请稍后重试');
    }

    // 失败、已过期、或者 pending 卡死：接管这次执行
    await this.records.update(existing.id, {
      requestHash: options.requestHash,
      status: 'pending',
      httpStatus: 0,
      responseBody: null,
      errorMessage: null,
      expiresAt,
    });
    return { claimed: true, id: existing.id };
  }

  private async executeAndRecord<T>(
    id: number,
    execute: () => Promise<T>,
  ): Promise<T> {
    try {
      const value = await execute();
      await this.records
        .update(id, {
          status: 'success',
          httpStatus: 200,
          // 先过一遍 JSON 序列化：MySQL 存的就是 JSON，提前转换能避免 Date/undefined 之类的隐式差异
          responseBody: JSON.parse(JSON.stringify(value ?? null)),
          errorMessage: null,
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `幂等结果落库失败（不影响本次响应）：${this.describe(error)}`,
          ),
        );
      return value;
    } catch (error) {
      await this.records
        .update(id, {
          status: 'failed',
          httpStatus: 0,
          responseBody: null,
          errorMessage: this.describe(error).slice(0, 480),
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /** 清理过期记录；失败不影响主流程，按分钟节流避免每次请求都扫表。 */
  private purgeExpired() {
    const now = Date.now();
    if (now - this.lastPurgeAt < 60_000) return;
    this.lastPurgeAt = now;
    void this.records
      .query('DELETE FROM idempotency_records WHERE expiresAt < ? LIMIT 200', [
        new Date(now),
      ])
      .catch(() => undefined);
  }

  private assertKey(key: string): string {
    const value = String(key ?? '').trim();
    if (!KEY_PATTERN.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key 不合法：只允许字母、数字和 . _ : - ，长度 8-128',
      );
    }
    return value;
  }

  private isDuplicate(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 'ER_DUP_ENTRY' || code === 'SQLITE_CONSTRAINT';
  }

  private describe(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    try {
      return JSON.stringify(error);
    } catch {
      return '未知错误';
    }
  }
}
