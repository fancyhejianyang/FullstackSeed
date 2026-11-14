/**
 * 妙手请求的公共小工具。
 *
 * 拆自 `MiaoshouTemuFullService`：限流退避与错误文本提取在发布、写入、轮询多处用到，
 * 独立出来避免各服务各写一份。
 */

/** 从 Nest HttpException / Error / 任意包装里取出可读的错误文本。 */
export function errorTextOf(error: unknown): string {
  const anyError = error as { message?: unknown; getResponse?: () => unknown };
  const response =
    typeof anyError?.getResponse === 'function'
      ? anyError.getResponse()
      : anyError?.message;
  if (typeof response === 'string') return response;
  if (response && typeof response === 'object') {
    const message = (response as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join('; ');
  }
  try {
    return JSON.stringify(response ?? '');
  } catch {
    return '';
  }
}

/**
 * 判断是否属于「限流，可以退避重试」。
 *
 * 优先读客户端给出的结构化 code；老调用方抛的中文文本作为兜底，
 * 保证还没改造的调用点行为不变。
 */
export function isRateLimited(error: unknown): boolean {
  const anyError = error as { getResponse?: () => unknown } | null;
  const response =
    typeof anyError?.getResponse === 'function' ? anyError.getResponse() : null;
  const code =
    response && typeof response === 'object'
      ? (response as { code?: unknown }).code
      : undefined;
  if (code === 'UPSTREAM_RATE_LIMIT') return true;
  const text = errorTextOf(error);
  return text.includes('频率超限') || text.includes('too many request');
}

/** 读取上游建议的退避时长（毫秒），没有就退回默认值 */
export function retryAfterMs(error: unknown, fallback = 1200): number {
  const anyError = error as { getResponse?: () => unknown } | null;
  const response =
    typeof anyError?.getResponse === 'function' ? anyError.getResponse() : null;
  const value =
    response && typeof response === 'object'
      ? Number((response as { retryAfterMs?: unknown }).retryAfterMs)
      : NaN;
  if (Number.isFinite(value) && value > 0) return Math.min(value, 60_000);
  return fallback;
}

/** 妙手按账户每秒限流，批量动作稍微退避重试一次就够了，不要打成请求风暴。 */
export async function postWithRateLimitRetry<T>(
  run: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isRateLimited(error) || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs(error)));
    }
  }
}
