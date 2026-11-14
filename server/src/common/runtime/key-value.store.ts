import { Logger } from '@nestjs/common';

/**
 * 运行态键值存储。
 *
 * 只覆盖「重启可丢、但多实例之间必须看到同一份」的那类数据：租约、短 TTL 缓存、计数器。
 * 业务数据一律走数据库，不要往这里塞。
 */
export interface KeyValueStore {
  readonly kind: 'memory' | 'redis';
  get(key: string): Promise<string | null>;
  /** ttlMs <= 0 表示不过期 */
  set(key: string, value: string, ttlMs: number): Promise<void>;
  del(key: string): Promise<void>;
  /** SET NX：抢不到返回 false */
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  /** 值相等才删，避免删掉别人刚续上的租约 */
  deleteIfValue(key: string, value: string): Promise<boolean>;
  close(): Promise<void>;
}

type Entry = { value: string; expiresAt: number };

/**
 * 进程内实现：单实例部署的默认值，行为与改造前完全一致。
 * 多实例下每个进程各有一份，互不可见，所以只适合本地开发或单实例。
 */
export class MemoryKeyValueStore implements KeyValueStore {
  readonly kind = 'memory' as const;
  private readonly entries = new Map<string, Entry>();
  private readonly sweeper?: ReturnType<typeof setInterval>;

  constructor(
    private readonly options: {
      /** 超过上限时按最早过期淘汰，防止泄漏式增长 */
      maxEntries?: number;
      /** <= 0 关闭后台清理，测试里用 */
      sweepIntervalMs?: number;
      now?: () => number;
    } = {},
  ) {
    const interval = options.sweepIntervalMs ?? 60_000;
    if (interval > 0) {
      this.sweeper = setInterval(() => this.sweep(), interval);
      this.sweeper.unref?.();
    }
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  async get(key: string): Promise<string | null> {
    return this.read(key);
  }

  /** 同步读，供 setIfAbsent/deleteIfValue 做原子判断 */
  private read(key: string): string | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt > 0 && entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  private write(key: string, value: string, ttlMs: number): void {
    this.entries.set(key, {
      value,
      expiresAt: ttlMs > 0 ? this.now() + ttlMs : 0,
    });
    this.evictIfNeeded();
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.write(key, value, ttlMs);
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key);
  }

  /**
   * 注意：这里必须同步完成「检查 + 写入」。
   * 拆成 `await this.get()` 再 `set` 的话，同一 tick 里并发发起的三次抢占会全部看到空值，
   * 租约就失效了。
   */
  async setIfAbsent(
    key: string,
    value: string,
    ttlMs: number,
  ): Promise<boolean> {
    if (this.read(key) !== null) return false;
    this.write(key, value, ttlMs);
    return true;
  }

  async deleteIfValue(key: string, value: string): Promise<boolean> {
    if (this.read(key) !== value) return false;
    this.entries.delete(key);
    return true;
  }

  async close(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    this.entries.clear();
  }

  /** 测试与排查用 */
  size() {
    return this.entries.size;
  }

  private sweep() {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt > 0 && entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  private evictIfNeeded() {
    const limit = this.options.maxEntries ?? 5000;
    if (this.entries.size <= limit) return;
    // Map 保持插入顺序，逐个淘汰到上限以内
    for (const key of this.entries.keys()) {
      if (this.entries.size <= limit) break;
      this.entries.delete(key);
    }
  }
}

/** ioredis 里我们实际用到的那几个命令，抽出来便于单测替身 */
export interface RedisCommandClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    ...args: Array<string | number>
  ): Promise<string | null>;
  del(key: string): Promise<number>;
  eval(
    script: string,
    numKeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
  quit(): Promise<string>;
  disconnect(): void;
}

const DELETE_IF_EQUAL = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

export class RedisKeyValueStore implements KeyValueStore {
  readonly kind = 'redis' as const;

  constructor(
    private readonly client: RedisCommandClient,
    private readonly prefix = 'seed:runtime:',
  ) {}

  private key(key: string) {
    return `${this.prefix}${key}`;
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(this.key(key));
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    if (ttlMs > 0) await this.client.set(this.key(key), value, 'PX', ttlMs);
    else await this.client.set(this.key(key), value);
  }

  async del(key: string): Promise<void> {
    await this.client.del(this.key(key));
  }

  async setIfAbsent(
    key: string,
    value: string,
    ttlMs: number,
  ): Promise<boolean> {
    const result =
      ttlMs > 0
        ? await this.client.set(this.key(key), value, 'PX', ttlMs, 'NX')
        : await this.client.set(this.key(key), value, 'NX');
    return result === 'OK';
  }

  async deleteIfValue(key: string, value: string): Promise<boolean> {
    const result = await this.client.eval(
      DELETE_IF_EQUAL,
      1,
      this.key(key),
      value,
    );
    return Number(result) === 1;
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

/**
 * Redis 挂了不能把业务一起拖死：出错就降级到进程内存储并记一条日志。
 *
 * 降级期间多实例会各自为政（和改造前一样），属于「有损但可用」；
 * 恢复后自动切回 Redis，不需要重启。
 */
export class ResilientKeyValueStore implements KeyValueStore {
  readonly kind: 'memory' | 'redis';
  private degradedUntil = 0;
  private lastWarnAt = 0;

  constructor(
    private readonly primary: KeyValueStore,
    private readonly fallback: KeyValueStore,
    private readonly logger: Pick<Logger, 'warn'>,
    private readonly degradeMs = 10_000,
  ) {
    this.kind = primary.kind;
  }

  private async run<T>(
    action: string,
    primary: () => Promise<T>,
    secondary: () => Promise<T>,
  ): Promise<T> {
    if (Date.now() < this.degradedUntil) return secondary();
    try {
      return await primary();
    } catch (error) {
      this.degrade(action, error);
      return secondary();
    }
  }

  private degrade(action: string, error: unknown) {
    this.degradedUntil = Date.now() + this.degradeMs;
    // 冷却期内不重复刷屏，Redis 长时间不可用时日志不会淹掉别的信息
    if (Date.now() - this.lastWarnAt < this.degradeMs) return;
    this.lastWarnAt = Date.now();
    this.logger.warn(
      `运行态存储 Redis 不可用，临时降级为进程内（多实例可能重复执行）: ${action} ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  get(key: string) {
    return this.run(
      'get',
      () => this.primary.get(key),
      () => this.fallback.get(key),
    );
  }

  set(key: string, value: string, ttlMs: number) {
    return this.run(
      'set',
      () => this.primary.set(key, value, ttlMs),
      () => this.fallback.set(key, value, ttlMs),
    );
  }

  del(key: string) {
    return this.run(
      'del',
      () => this.primary.del(key),
      () => this.fallback.del(key),
    );
  }

  setIfAbsent(key: string, value: string, ttlMs: number) {
    return this.run(
      'setIfAbsent',
      () => this.primary.setIfAbsent(key, value, ttlMs),
      () => this.fallback.setIfAbsent(key, value, ttlMs),
    );
  }

  deleteIfValue(key: string, value: string) {
    return this.run(
      'deleteIfValue',
      () => this.primary.deleteIfValue(key, value),
      () => this.fallback.deleteIfValue(key, value),
    );
  }

  async close(): Promise<void> {
    await this.primary.close().catch(() => undefined);
    await this.fallback.close().catch(() => undefined);
  }
}

/**
 * 只有配置了 REDIS_URL 才用 Redis；没配就老老实实用内存，不引入隐式行为。
 *
 * 这里对 ioredis 做延迟 require：没装 Redis 依赖的环境（比如只跑单测的容器）也能正常启动。
 */
export function createKeyValueStore(options: {
  redisUrl?: string;
  logger?: Pick<Logger, 'warn' | 'log'>;
}): KeyValueStore {
  const memory = new MemoryKeyValueStore();
  const url = options.redisUrl?.trim();
  if (!url) {
    options.logger?.log(
      '运行态存储：进程内（单实例）。要多实例部署请配置 REDIS_URL',
    );
    return memory;
  }

  let RedisCtor: new (url: string, opts: Record<string, unknown>) => unknown;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    RedisCtor = require('ioredis') as typeof RedisCtor;
  } catch {
    options.logger?.warn('已配置 REDIS_URL 但未安装 ioredis，回退进程内存储');
    return memory;
  }

  const client = new RedisCtor(url, {
    connectTimeout: 3000,
    // 启动瞬间连接还没就绪，命令先进队列：给 1.5s 上限，
    // 超时就抛错交给 ResilientKeyValueStore 降级，不会让定时任务堆在队列里不动
    enableOfflineQueue: true,
    commandTimeout: 1500,
    maxRetriesPerRequest: 1,
    retryStrategy: (times: number) => Math.min(times * 500, 5000),
  });
  const emitter = client as { on?: (event: string, fn: (...args: unknown[]) => void) => void };
  emitter.on?.('error', (error) => {
    options.logger?.warn(
      `运行态存储 Redis 连接异常：${error instanceof Error ? error.message : String(error)}`,
    );
  });
  options.logger?.log('运行态存储：Redis');
  return new ResilientKeyValueStore(
    new RedisKeyValueStore(client as RedisCommandClient),
    memory,
    options.logger ?? new Logger('RuntimeStore'),
  );
}
