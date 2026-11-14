import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { getRuntimeStore, type KeyValueStore } from './runtime-store';

const LEASE_PREFIX = 'lease:';
const tickLogger = new Logger('ScheduledTick');

export type Lease = {
  /** 已带前缀的完整键 */
  key: string;
  /** 持有者令牌，释放时要对得上 */
  token: string;
  name: string;
};

/** 抢到返回租约，已经被别的实例/上一次执行占着则返回 null */
export async function acquireLease(
  name: string,
  ttlMs: number,
  store: KeyValueStore = getRuntimeStore(),
  token: string = randomUUID(),
): Promise<Lease | null> {
  const key = `${LEASE_PREFIX}${name}`;
  const acquired = await store.setIfAbsent(key, token, ttlMs);
  return acquired ? { key, token, name } : null;
}

/**
 * 释放只删自己那一份：TTL 到期被别人抢到后，慢执行的旧持有者不能把新租约删掉。
 */
export async function releaseLease(
  lease: Lease,
  store: KeyValueStore = getRuntimeStore(),
): Promise<void> {
  await store.deleteIfValue(lease.key, lease.token);
}

/**
 * 拿到租约才执行，执行完（含抛错）立刻释放。
 *
 * 返回 null 表示这次没抢到，调用方按「跳过」处理，不要当成失败。
 */
export async function withLease<T>(
  name: string,
  ttlMs: number,
  run: () => Promise<T>,
  options: { store?: KeyValueStore; onSkip?: () => void } = {},
): Promise<T | null> {
  const store = options.store ?? getRuntimeStore();
  const lease = await acquireLease(name, ttlMs, store);
  if (!lease) {
    options.onSkip?.();
    return null;
  }
  try {
    return await run();
  } finally {
    await releaseLease(lease, store).catch((error: unknown) => {
      tickLogger.warn(
        `释放租约失败 ${name}：${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }
}

/**
 * 定时任务入口：同一时刻全集群只跑一份。
 *
 * `ttlMs` 要大于单次执行的最长耗时，否则慢任务会超时后被别的实例重复执行。
 * 本身不抛错——调用点都在 `setInterval` 里，抛出去就是 unhandledRejection。
 */
export async function runScheduledTick(
  name: string,
  ttlMs: number,
  run: () => Promise<unknown>,
): Promise<void> {
  try {
    await withLease(`tick:${name}`, ttlMs, run, {
      onSkip: () => tickLogger.debug(`跳过 ${name}：其他实例正在执行`),
    });
  } catch (error) {
    tickLogger.error(
      `定时任务 ${name} 执行失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
