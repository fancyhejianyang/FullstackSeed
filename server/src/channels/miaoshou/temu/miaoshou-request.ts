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
  try {
    return JSON.stringify(response ?? '');
  } catch {
    return '';
  }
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
      const text = errorTextOf(error);
      const rateLimited =
        text.includes('频率超限') || text.includes('too many request');
      if (!rateLimited || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
}
