import { MemoryKeyValueStore } from './key-value.store';
import {
  inspectUpstreamThrottle,
  reserveUpstreamSlot,
  resetUpstreamThrottle,
  waitForUpstreamSlot,
} from './upstream-throttle';

const newStore = () => new MemoryKeyValueStore({ sweepIntervalMs: 0 });

describe('reserveUpstreamSlot', () => {
  it('按固定间隔依次发号，不重叠', async () => {
    const store = newStore();
    const now = () => 1_000_000;
    const options = { store, now };

    expect(await reserveUpstreamSlot('miaoshou', 1000, options)).toBe(0);
    expect(await reserveUpstreamSlot('miaoshou', 1000, options)).toBe(1000);
    expect(await reserveUpstreamSlot('miaoshou', 1000, options)).toBe(2000);
  });

  it('空闲超过一个间隔后不用再等，也不会累计欠账', async () => {
    const store = newStore();
    let now = 1_000_000;
    const options = { store, now: () => now };

    await reserveUpstreamSlot('miaoshou', 1000, options);
    await reserveUpstreamSlot('miaoshou', 1000, options);
    now += 30_000;
    expect(await reserveUpstreamSlot('miaoshou', 1000, options)).toBe(0);
    expect(await reserveUpstreamSlot('miaoshou', 1000, options)).toBe(1000);
  });

  it('并发调用拿到的时间片互不重叠（模拟两个实例共用存储）', async () => {
    const store = newStore();
    const now = () => 1_000_000;
    const waits = await Promise.all([
      reserveUpstreamSlot('miaoshou', 1000, { store, now }),
      reserveUpstreamSlot('miaoshou', 1000, { store, now }),
      reserveUpstreamSlot('miaoshou', 1000, { store, now }),
    ]);
    expect([...waits].sort((a, b) => a - b)).toEqual([0, 1000, 2000]);
  });

  it('不同上游互不影响', async () => {
    const store = newStore();
    const now = () => 1_000_000;
    await reserveUpstreamSlot('miaoshou', 1000, { store, now });
    expect(await reserveUpstreamSlot('temu', 1000, { store, now })).toBe(0);
  });

  it('interval <= 0 时不排队、不占用存储', async () => {
    const store = newStore();
    expect(await reserveUpstreamSlot('miaoshou', 0, { store })).toBe(0);
    expect(await reserveUpstreamSlot('miaoshou', -1, { store })).toBe(0);
    expect(store.size()).toBe(0);
  });

  it('排队超过上限时先放行并告警，返回上限而不是无限等', async () => {
    const store = newStore();
    const now = () => 1_000_000;
    for (let index = 0; index < 5; index += 1) {
      await reserveUpstreamSlot('miaoshou', 1000, { store, now });
    }
    const wait = await reserveUpstreamSlot('miaoshou', 1000, {
      store,
      now,
      maxWaitMs: 5000,
    });
    expect(wait).toBe(5000);
  });

  it('resetUpstreamThrottle 清掉状态后立刻可发', async () => {
    const store = newStore();
    const now = () => 1_000_000;
    await reserveUpstreamSlot('miaoshou', 1000, { store, now });
    await resetUpstreamThrottle('miaoshou', store);
    expect(await reserveUpstreamSlot('miaoshou', 1000, { store, now })).toBe(0);
  });
});

describe('waitForUpstreamSlot', () => {
  it('真的等满自己的时间片', async () => {
    const store = newStore();
    await waitForUpstreamSlot('slow', 40, { store });
    const started = Date.now();
    await waitForUpstreamSlot('slow', 40, { store });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(30);
    expect(elapsed).toBeLessThan(500);
  });

  it('interval 为 0 时立即返回', async () => {
    const store = newStore();
    const started = Date.now();
    await waitForUpstreamSlot('off', 0, { store });
    expect(Date.now() - started).toBeLessThan(20);
  });
});

describe('inspectUpstreamThrottle', () => {
  it('没人排队时等待为 0', async () => {
    const store = newStore();
    const snapshot = await inspectUpstreamThrottle('miaoshou', 1000, { store, now: () => 1_000_000 });
    expect(snapshot).toEqual({ intervalMs: 1000, nextAt: 0, waitMs: 0, queueAhead: 0 });
  });

  it('按已预约的时间片折算还要等多久、前面几个', async () => {
    const store = newStore();
    const now = () => 1_000_000;
    // 第 1 个立刻发（占 1000000），第 2 个等 1000，第 3 个等 2000，队尾落在 1002000
    await reserveUpstreamSlot('miaoshou', 1000, { store, now });
    await reserveUpstreamSlot('miaoshou', 1000, { store, now });
    await reserveUpstreamSlot('miaoshou', 1000, { store, now });

    const snapshot = await inspectUpstreamThrottle('miaoshou', 1000, { store, now });
    // 新请求排在队尾之后一格，所以等 2000 + 1000
    expect(snapshot.nextAt).toBe(1_002_000);
    expect(snapshot.waitMs).toBe(3000);
    // 前面有 3 个：正在用队尾的那个 + 队尾之前的两格
    expect(snapshot.queueAhead).toBe(3);
    // 等待时间与“前面几个 × 间隔”一致，前端两个数不会自相矛盾
    expect(snapshot.waitMs).toBe(snapshot.queueAhead * 1000);
  });

  it('查询本身不占号，连续查多次结果不变', async () => {
    const store = newStore();
    let now = 1_000_000;
    const options = { store, now: () => now };
    await reserveUpstreamSlot('miaoshou', 1000, options);
    await reserveUpstreamSlot('miaoshou', 1000, options);
    now += 500;
    const first = await inspectUpstreamThrottle('miaoshou', 1000, options);
    const second = await inspectUpstreamThrottle('miaoshou', 1000, options);
    expect(second).toEqual(first);
    // 查完再排，仍然接在队尾之后（1001000 + 1000 - 1000500），没有被查询“吃掉”名额
    expect(await reserveUpstreamSlot('miaoshou', 1000, options)).toBe(1500);
  });

  it('排号过期后视为空闲', async () => {
    const store = newStore();
    let now = 1_000_000;
    await reserveUpstreamSlot('miaoshou', 1000, { store, now: () => now });
    now += 10_000;
    const snapshot = await inspectUpstreamThrottle('miaoshou', 1000, { store, now: () => now });
    expect(snapshot.waitMs).toBe(0);
    expect(snapshot.queueAhead).toBe(0);
  });

  it('interval <= 0 时直接返回零值，不读存储', async () => {
    const store = newStore();
    const snapshot = await inspectUpstreamThrottle('miaoshou', 0, { store });
    expect(snapshot).toEqual({ intervalMs: 0, nextAt: 0, waitMs: 0, queueAhead: 0 });
  });
});
