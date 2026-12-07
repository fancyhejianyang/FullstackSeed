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

/** 排队现状快照：给「现在提交要等多久」这类问题一个可展示的答案 */
export interface UpstreamThrottleSnapshot {
  /** 生效的最小间隔（ms），0 表示该上游没开排队 */
  intervalMs: number;
  /** 队列尾部（最后一次已预约的时间片）的时间戳，0 表示当前空闲 */
  nextAt: number;
  /** 现在提交一个请求要等多久（ms）；空闲时为 0 */
  waitMs: number;
  /** 排在这个新请求前面的请求数；空闲时为 0 */
  queueAhead: number;
}

/** 该上游没开排队时的固定快照 */
const NO_QUEUE: UpstreamThrottleSnapshot = { intervalMs: 0, nextAt: 0, waitMs: 0, queueAhead: 0 };

/**
 * 只读地看一眼某个上游的排队情况，不改动排号。
 *
 * 之所以要“只读”：如果为了查状态也去 reserve 一个时间片，看一眼就把后面的请求往后推一格。
 * 这里读到的是别人已经预约好的时间片，足够回答“还要等多久”。
 */
export async function inspectUpstreamThrottle(
  name: string,
  intervalMs: number,
  options: { store?: KeyValueStore; now?: () => number } = {},
): Promise<UpstreamThrottleSnapshot> {
  if (!(intervalMs > 0)) return NO_QUEUE;
  const store = options.store ?? getRuntimeStore();
  const current = (options.now ?? Date.now)();
  const last = Number(await store.get(`${NEXT_AT_PREFIX}${name}`)) || 0;
  const delay = last - current;
  // 队列尾部已过去 = 空闲：新请求立刻可发，不用等也不用排
  if (delay <= 0) return { intervalMs, nextAt: 0, waitMs: 0, queueAhead: 0 };
  return {
    intervalMs,
    nextAt: last,
    // 新请求拿到的是队尾之后的一格，所以要额外等一个间隔
    waitMs: delay + intervalMs,
    // 队尾之前还有几格，加上正在使用队尾的那一个
    queueAhead: Math.round(delay / intervalMs) + 1,
  };
}

/** 测试与运维用：清掉某个上游的节流状态 */
export async function resetUpstreamThrottle(
  name: string,
  store: KeyValueStore = getRuntimeStore(),
): Promise<void> {
  await store.del(`${NEXT_AT_PREFIX}${name}`);
}
