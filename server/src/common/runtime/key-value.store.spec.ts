import {
  MemoryKeyValueStore,
  RedisKeyValueStore,
  ResilientKeyValueStore,
  createKeyValueStore,
  type RedisCommandClient,
} from './key-value.store';

/** 记录命令的最小 ioredis 替身 */
class FakeRedis implements RedisCommandClient {
  readonly calls: Array<{ command: string; args: Array<string | number> }> = [];
  readonly data = new Map<string, string>();
  /** 下一次 SET NX 直接返回 null，模拟已被占用 */
  occupied = false;
  failNext = false;

  async get(key: string) {
    this.track('get', key);
    return this.data.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: Array<string | number>) {
    this.track('set', key, value, ...args);
    const nx = args.includes('NX');
    if (nx && (this.occupied || this.data.has(key))) return null;
    this.data.set(key, value);
    return 'OK';
  }

  async del(key: string) {
    this.track('del', key);
    return this.data.delete(key) ? 1 : 0;
  }

  async eval(_script: string, _numKeys: number, ...args: Array<string | number>) {
    this.track('eval', ...args);
    if (this.failNext) throw new Error('redis down');
    const [key, expected] = args.map(String);
    if (this.data.get(key) !== expected) return 0;
    this.data.delete(key);
    return 1;
  }

  async quit() {
    this.track('quit');
    return 'OK';
  }

  disconnect() {
    this.track('disconnect');
  }

  private track(command: string, ...args: Array<string | number>) {
    this.calls.push({ command, args });
  }
}

describe('MemoryKeyValueStore', () => {
  it('读写与删除', async () => {
    const store = new MemoryKeyValueStore({ sweepIntervalMs: 0 });
    await store.set('a', '1', 1000);
    expect(await store.get('a')).toBe('1');
    await store.del('a');
    expect(await store.get('a')).toBeNull();
  });

  it('到期后读到 null 并顺手清掉', async () => {
    let now = 1_000;
    const store = new MemoryKeyValueStore({
      sweepIntervalMs: 0,
      now: () => now,
    });
    await store.set('a', '1', 500);
    now = 1_499;
    expect(await store.get('a')).toBe('1');
    now = 1_500;
    expect(await store.get('a')).toBeNull();
    expect(store.size()).toBe(0);
  });

  it('ttl 为 0 表示不过期', async () => {
    let now = 1_000;
    const store = new MemoryKeyValueStore({
      sweepIntervalMs: 0,
      now: () => now,
    });
    await store.set('a', '1', 0);
    now += 10 * 365 * 24 * 3600 * 1000;
    expect(await store.get('a')).toBe('1');
  });

  it('setIfAbsent 只让第一个写入成功', async () => {
    const store = new MemoryKeyValueStore({ sweepIntervalMs: 0 });
    expect(await store.setIfAbsent('lock', 'a', 1000)).toBe(true);
    expect(await store.setIfAbsent('lock', 'b', 1000)).toBe(false);
    expect(await store.get('lock')).toBe('a');
  });

  it('deleteIfValue 不会删掉别人的值', async () => {
    const store = new MemoryKeyValueStore({ sweepIntervalMs: 0 });
    await store.set('lock', 'holder-2', 1000);
    expect(await store.deleteIfValue('lock', 'holder-1')).toBe(false);
    expect(await store.get('lock')).toBe('holder-2');
  });

  it('超过上限按插入顺序淘汰，避免无界增长', async () => {
    const store = new MemoryKeyValueStore({
      sweepIntervalMs: 0,
      maxEntries: 2,
    });
    await store.set('a', '1', 1000);
    await store.set('b', '2', 1000);
    await store.set('c', '3', 1000);
    expect(store.size()).toBe(2);
    expect(await store.get('a')).toBeNull();
    expect(await store.get('c')).toBe('3');
  });
});

describe('RedisKeyValueStore', () => {
  it('键统一加前缀，写值带 PX 过期', async () => {
    const client = new FakeRedis();
    const store = new RedisKeyValueStore(client, 'p:');
    await store.set('a', '1', 3000);
    expect(client.calls[0]).toEqual({
      command: 'set',
      args: ['p:a', '1', 'PX', 3000],
    });
    expect(await store.get('a')).toBe('1');
  });

  it('setIfAbsent 用 SET NX，被占用时返回 false', async () => {
    const client = new FakeRedis();
    client.occupied = true;
    const store = new RedisKeyValueStore(client);
    expect(await store.setIfAbsent('lock', 'me', 1000)).toBe(false);
    expect(client.calls[0].args).toContain('NX');
  });

  it('deleteIfValue 走 Lua 比较后删除', async () => {
    const client = new FakeRedis();
    const store = new RedisKeyValueStore(client, 'p:');
    await store.set('lock', 'me', 1000);
    expect(await store.deleteIfValue('lock', 'me')).toBe(true);
    expect(await store.get('lock')).toBeNull();
    expect(client.calls.some((call) => call.command === 'eval')).toBe(true);
  });

  it('关闭时先 quit，失败才 disconnect', async () => {
    const client = new FakeRedis();
    client.quit = async () => {
      throw new Error('connection already closed');
    };
    const disconnects: string[] = [];
    client.disconnect = () => disconnects.push('disconnect');
    await new RedisKeyValueStore(client).close();
    expect(disconnects).toEqual(['disconnect']);
  });
});

describe('ResilientKeyValueStore', () => {
  const warn = { warn: jest.fn() };

  beforeEach(() => warn.warn.mockClear());

  it('Redis 出错时降级到进程内，租约仍可用，且只告警一次', async () => {
    const client = new FakeRedis();
    client.set = async () => {
      throw new Error('ECONNREFUSED');
    };
    const store = new ResilientKeyValueStore(
      new RedisKeyValueStore(client),
      new MemoryKeyValueStore({ sweepIntervalMs: 0 }),
      warn,
    );

    expect(store.kind).toBe('redis');
    expect(await store.setIfAbsent('lock', 'me', 1000)).toBe(true);
    expect(await store.setIfAbsent('lock', 'other', 1000)).toBe(false);
    expect(await store.deleteIfValue('lock', 'me')).toBe(true);
    expect(warn.warn).toHaveBeenCalledTimes(1);
    expect(String(warn.warn.mock.calls[0][0])).toContain('降级');
  });

  it('降级期间 Redis 里已有的值读不到（有损），恢复后自动读回', async () => {
    const client = new FakeRedis();
    const store = new ResilientKeyValueStore(
      new RedisKeyValueStore(client),
      new MemoryKeyValueStore({ sweepIntervalMs: 0 }),
      warn,
      10,
    );
    await store.set('hold', 'v', 60_000);

    const original = client.get.bind(client);
    client.get = async () => {
      throw new Error('ECONNREFUSED');
    };
    expect(await store.get('hold')).toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 20));
    client.get = original;
    expect(await store.get('hold')).toBe('v');
  });

  it('冷却期过后会重新尝试 Redis', async () => {
    let fail = true;
    const client = new FakeRedis();
    const original = client.get.bind(client);
    client.get = async (key: string) => {
      if (fail) throw new Error('ECONNREFUSED');
      return original(key);
    };
    const store = new ResilientKeyValueStore(
      new RedisKeyValueStore(client),
      new MemoryKeyValueStore({ sweepIntervalMs: 0 }),
      warn,
      10,
    );

    await store.get('a');
    fail = false;
    await new Promise((resolve) => setTimeout(resolve, 20));
    client.data.set('seed:runtime:a', 'from-redis');
    expect(await store.get('a')).toBe('from-redis');
  });
});

describe('createKeyValueStore', () => {
  const log = { log: jest.fn(), warn: jest.fn() };

  beforeEach(() => {
    log.log.mockClear();
    log.warn.mockClear();
  });

  it('没有 REDIS_URL 时用进程内实现，并提示单实例', () => {
    const store = createKeyValueStore({ logger: log });
    expect(store.kind).toBe('memory');
    expect(String(log.log.mock.calls[0][0])).toContain('单实例');
  });

  it('空白 REDIS_URL 视为未配置', () => {
    expect(createKeyValueStore({ redisUrl: '   ', logger: log }).kind).toBe(
      'memory',
    );
  });
});
