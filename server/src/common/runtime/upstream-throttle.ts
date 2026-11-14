import { Logger } from '@nestjs/common';
import { acquireLease, releaseLease } from './distributed-lease';
import { getRuntimeStore, type KeyValueStore } from './runtime-store';

const throttleLogger = new Logger('UpstreamThrottle');
/** 默认最长排队 15s：超过就放行（宁可撞一次 429，也不要让请求挂在队列里超时） */
const DEFAULT_MAX_WAIT_MS = 15_000;
/** 抢不到「发号」锁时的重试间隔，带抖动避免多实例同步撞车 */
const LOCK_RETRY_BASE_MS = 12;

const NEXT_AT_PREFIX = 'throttle:next:';
const LOCK_PREFIX = 'throttle:lock:';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 上游调用节流：给每个调用者分配一个「可发请求的时间片」，跨实例串行排队。
 *
 * 妙手是按**账号**限流的（约 1 次/秒），进程内限流在多实例下等于没限：两个实例各自 1 QPS
 * 就是 2 QPS。这里把「下一次可发时间」放进运行态存储，并加一把短锁做读-改-写，
 * 保证不同实例拿到的时间片互不重叠、且均匀分布（不是固定窗口，避免窗口边界连发两次）。
 *
 * 返回需要等待的毫秒数（调用方自己 sleep，便于测试与超时控制）。
 */
export async function reserveUpstreamSlot(
  name: string,
  intervalMs: number,
  options: { store?: KeyValueStore; now?: () => number; maxWaitMs?: number } = {},
): Promise<number> {
  if (!(intervalMs > 0)) return 0;
  const store = options.store ?? getRuntimeStore();
  const now = options.now ?? Date.now;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const nextAtKey = `${NEXT_AT_PREFIX}${name}`;
  const lockKey = `${LOCK_PREFIX}${name}`;

  const deadline = now() + maxWaitMs + intervalMs;
  while (now() < deadline) {
    const lease = await acquireLease(lockKey, Math.max(intervalMs, 2000), store);
    if (!lease) {
      // 别的实例正在发号，等一下再来
      await sleep(LOCK_RETRY_BASE_MS + Math.floor(Math.random() * LOCK_RETRY_BASE_MS));
      continue;
    }
    try {
      const current = now();
      const last = Number(await store.get(nextAtKey)) || 0;
      const slot = Math.max(current, last + intervalMs);
      // 多留 4 个周期的 TTL：长时间没人调用时自然过期，不需要额外清理
      await store.set(nextAtKey, String(slot), intervalMs * 4);
      const wait = slot - current;
      if (wait > maxWaitMs) {
        throttleLogger.warn(
          `上游 ${name} 排队已超过 ${maxWaitMs}ms（本应等 ${wait}ms），先放行，可能撞一次限流`,
        );
        return maxWaitMs;
      }
      return wait;
    } finally {
      await releaseLease(lease, store).catch(() => undefined);
    }
  }
  throttleLogger.warn(`上游 ${name} 排队等待发号超时，先放行`);
  return 0;
}

/** 排队到自己的时间片再返回；intervalMs <= 0 时不做任何等待 */
export async function waitForUpstreamSlot(
  name: string,
  intervalMs: number,
  options: { store?: KeyValueStore; now?: () => number; maxWaitMs?: number } = {},
): Promise<void> {
  const wait = await reserveUpstreamSlot(name, intervalMs, options);
  if (wait > 0) await sleep(wait);
}

/** 测试与运维用：清掉某个上游的节流状态 */
export async function resetUpstreamThrottle(
  name: string,
  store: KeyValueStore = getRuntimeStore(),
): Promise<void> {
  await store.del(`${NEXT_AT_PREFIX}${name}`);
}
