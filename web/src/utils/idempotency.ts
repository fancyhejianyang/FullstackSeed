/**
 * 写接口幂等键。
 *
 * 用途：请求超时或网络断开后重试时，后端能认出「这是同一次写入」，
 * 不会在妙手采集箱里生成重复商品。
 *
 * 约定：
 * - 同一个业务对象在成功之前复用同一个键（失败重试不会重复建品）；
 * - 成功之后释放，下一次是全新的写入（允许用户刻意再写一次）。
 */
const keys = new Map<string, string>();

function randomToken(): string {
  const cryptoApi = typeof crypto !== 'undefined' ? crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function newIdempotencyKey(scope: string): string {
  const safeScope = scope.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 48);
  return `${safeScope}-${randomToken()}`.slice(0, 120);
}

/** 取（或新建）某个业务对象当前的幂等键 */
export function idempotencyKeyFor(scope: string, targetId: string): string {
  const cacheKey = `${scope}:${targetId}`;
  const existing = keys.get(cacheKey);
  if (existing) return existing;
  const created = newIdempotencyKey(scope);
  keys.set(cacheKey, created);
  return created;
}

/** 写入成功后释放，下一次写入会生成新键 */
export function releaseIdempotencyKey(scope: string, targetId: string): void {
  keys.delete(`${scope}:${targetId}`);
}
