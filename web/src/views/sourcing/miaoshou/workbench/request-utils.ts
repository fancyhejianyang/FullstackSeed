/**
 * 前端错误提示与限流重试的小工具。
 *
 * 拆自 `ProductWorkbench.vue`：列表、工作台、写入失败都要用同一套
 * 「取后端 message → toast」和「频率超限自动再试一次」的口径。
 */
import { ElMessage } from 'element-plus';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 后端把错误文案放在 response.data.message，取不到再退回原始错误。 */
export function apiErrorText(error: unknown): string {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  return error instanceof Error ? error.message : '';
}

export function toastError(error: unknown, fallback: string) {
  ElMessage.error({ message: apiErrorText(error) || fallback, grouping: true });
}

/** 妙手偶发「频率超限」：列表/详情这类读操作稍等片刻再试一次就够了。 */
export async function retryOnRateLimit<T>(run: () => Promise<T>, attempts = 2): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await run(); } catch (error) {
      if (attempt >= attempts || !apiErrorText(error).includes('频率超限')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
}
