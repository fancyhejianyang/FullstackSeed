import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { firstValueFrom, Observable, of } from 'rxjs';
import { IDEMPOTENCY_SCOPE, IDEMPOTENCY_TTL } from './idempotent.decorator';
import { IdempotencyService } from './idempotency.service';

export const IDEMPOTENCY_HEADER = 'idempotency-key';

/**
 * 写接口幂等拦截器。
 *
 * 只有请求带 `Idempotency-Key` 头时才介入；没有头的调用保持原有语义（不缓存、不拦截），
 * 这样脚本和旧前端不会被意外影响。
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly idempotency: IdempotencyService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const scope = this.reflector.getAllAndOverride<string>(IDEMPOTENCY_SCOPE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!scope) return next.handle();

    const request = context.switchToHttp().getRequest();
    const header = request?.headers?.[IDEMPOTENCY_HEADER];
    const key = String(
      Array.isArray(header) ? header[0] : (header ?? ''),
    ).trim();
    // 未带幂等键：保持原行为
    if (!key) return next.handle();

    // 同一个键换了请求体不该复用旧结果，用指纹识别误用
    if (!this.isJsonBody(request?.body)) {
      throw new BadRequestException(
        '带 Idempotency-Key 的请求必须是 JSON 对象，无法计算请求指纹',
      );
    }

    const ttl = this.reflector.getAllAndOverride<number>(IDEMPOTENCY_TTL, [
      context.getHandler(),
      context.getClass(),
    ]);
    const { value, replayed } = await this.idempotency.run({
      scope,
      key,
      userId: Number(request?.user?.userId ?? 0),
      requestHash: this.fingerprint(request.body),
      ttlSeconds: ttl,
      execute: () => firstValueFrom(next.handle()) as Promise<unknown>,
    });

    if (replayed) {
      context.switchToHttp().getResponse()?.setHeader?.('Idempotent-Replay', 'true');
    }
    return of(value);
  }

  private isJsonBody(body: unknown): boolean {
    return !!body && typeof body === 'object' && !Array.isArray(body);
  }

  private fingerprint(body: unknown): string {
    return createHash('sha256').update(this.stableStringify(body)).digest('hex');
  }

  /** 稳定序列化：对象键排序，避免同一份数据因键顺序不同算出不同指纹 */
  private stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value ?? null);
    }
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(
        ([key, item]) => `${JSON.stringify(key)}:${this.stableStringify(item)}`,
      )
      .join(',')}}`;
  }
}
