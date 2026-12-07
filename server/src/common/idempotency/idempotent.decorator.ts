import { applyDecorators, SetMetadata } from '@nestjs/common';

export const IDEMPOTENCY_SCOPE = 'idempotency:scope';
export const IDEMPOTENCY_TTL = 'idempotency:ttl';

/**
 * 给写接口开启幂等：客户端带 `Idempotency-Key` 头时生效，不带则保持原行为。
 *
 * @param scope 业务范围，同一键在不同 scope 下互不影响
 * @param ttlSeconds 结果保留时长，超过后同一个键可以重新执行
 */
export const Idempotent = (scope: string, ttlSeconds?: number) =>
  applyDecorators(
    SetMetadata(IDEMPOTENCY_SCOPE, scope),
    ...(ttlSeconds ? [SetMetadata(IDEMPOTENCY_TTL, ttlSeconds)] : []),
  );
