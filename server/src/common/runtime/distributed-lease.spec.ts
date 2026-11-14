import { MemoryKeyValueStore } from './key-value.store';
import {
  acquireLease,
  releaseLease,
  runScheduledTick,
  withLease,
} from './distributed-lease';
import { setRuntimeStore } from './runtime-store';

const newStore = () => new MemoryKeyValueStore({ sweepIntervalMs: 0 });

describe('acquireLease', () => {
  it('第二个拿不到同一把租约', async () => {
    const store = newStore();
    const first = await acquireLease('tick:x', 1000, store);
    expect(first).not.toBeNull();
    expect(await acquireLease('tick:x', 1000, store)).toBeNull();
  });

  it('释放后可以重新拿到，且换了新令牌', async () => {
    const store = newStore();
    const first = (await acquireLease('tick:x', 1000, store))!;
    await releaseLease(first, store);
    const second = (await acquireLease('tick:x', 1000, store))!;
    expect(second.token).not.toBe(first.token);
  });

  it('租约过期后别的实例可以接手', async () => {
    let now = 1_000;
    const store = new MemoryKeyValueStore({
      sweepIntervalMs: 0,
      now: () => now,
    });
    const first = (await acquireLease('tick:x', 500, store))!;
    now = 1_600;
    const second = await acquireLease('tick:x', 500, store);
    expect(second).not.toBeNull();
    // 旧持有者执行完再释放，不能删掉新持有者的租约
    await releaseLease(first, store);
    expect(await acquireLease('tick:x', 500, store)).toBeNull();
    expect(second!.token).not.toBe(first.token);
  });
});

describe('withLease', () => {
  it('同一时刻只有一份在执行，其余跳过', async () => {
    const store = newStore();
    let running = 0;
    let peak = 0;
    const run = async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return 'done';
    };

    const results = await Promise.all([
      withLease('tick:t', 1000, run, { store }),
      withLease('tick:t', 1000, run, { store }),
      withLease('tick:t', 1000, run, { store }),
    ]);

    expect(peak).toBe(1);
    expect(results.filter((item) => item === 'done')).toHaveLength(1);
    expect(results.filter((item) => item === null)).toHaveLength(2);
  });

  it('执行抛错也会释放租约，不会把任务永久卡住', async () => {
    const store = newStore();
    await expect(
      withLease(
        'tick:t',
        1000,
        async () => {
          throw new Error('boom');
        },
        { store },
      ),
    ).rejects.toThrow('boom');
    expect(await acquireLease('tick:t', 1000, store)).not.toBeNull();
  });
});

describe('runScheduledTick', () => {
  afterEach(() => setRuntimeStore(null));

  it('自己吞掉异常，避免 setInterval 里 unhandledRejection', async () => {
    setRuntimeStore(newStore());
    await expect(
      runScheduledTick('boom', 1000, async () => {
        throw new Error('上游炸了');
      }),
    ).resolves.toBeUndefined();
  });

  it('别的实例持锁时直接跳过，不执行任务', async () => {
    const store = newStore();
    setRuntimeStore(store);
    const held = await acquireLease('tick:shared', 1000, store);
    expect(held).not.toBeNull();

    const run = jest.fn(async () => undefined);
    await runScheduledTick('shared', 1000, run);
    expect(run).not.toHaveBeenCalled();
  });

  it('正常结束后释放，下一轮还能跑', async () => {
    setRuntimeStore(newStore());
    const run = jest.fn(async () => undefined);
    await runScheduledTick('ok', 1000, run);
    await runScheduledTick('ok', 1000, run);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
