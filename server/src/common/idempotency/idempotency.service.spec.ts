import { BadRequestException, ConflictException } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';

type Row = {
  id: number;
  userId: number;
  scope: string;
  idemKey: string;
  requestHash: string;
  status: string;
  httpStatus: number;
  responseBody: Record<string, unknown> | null;
  errorMessage: string | null;
  expiresAt: Date;
  createdAt: Date;
};

/** 用内存表模拟 TypeORM 仓库，只实现幂等服务用到的四个方法 */
function fakeRepository() {
  const rows: Row[] = [];
  let seq = 1;
  return {
    rows,
    async insert(values: Omit<Row, 'id' | 'createdAt'>) {
      const duplicated = rows.some(
        (row) =>
          row.userId === values.userId &&
          row.scope === values.scope &&
          row.idemKey === values.idemKey,
      );
      if (duplicated) {
        const error = new Error('ER_DUP_ENTRY') as Error & { code: string };
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const row: Row = { ...values, id: seq++, createdAt: new Date() };
      rows.push(row);
      return { identifiers: [{ id: row.id }] };
    },
    async findOne(options: {
      where: { userId: number; scope: string; idemKey: string };
    }) {
      const { userId, scope, idemKey } = options.where;
      return (
        rows.find(
          (row) =>
            row.userId === userId && row.scope === scope && row.idemKey === idemKey,
        ) ?? null
      );
    },
    async update(id: number, patch: Partial<Row>) {
      const row = rows.find((item) => item.id === id);
      if (row) Object.assign(row, patch);
      return { affected: row ? 1 : 0 };
    },
    async query() {
      return [];
    },
  };
}

function build() {
  const repository = fakeRepository();
  const service = new IdempotencyService(repository as never);
  return { repository, service };
}

const base = {
  scope: 'miaoshou.collectBox.create',
  key: 'order-20261114-0001',
  userId: 7,
  requestHash: 'hash-a',
};

describe('IdempotencyService', () => {
  it('首次执行调用下游一次，并记录成功结果', async () => {
    const { service, repository } = build();
    const execute = jest.fn().mockResolvedValue({ detailId: 991 });

    const result = await service.run({ ...base, execute });

    expect(result).toEqual({ value: { detailId: 991 }, replayed: false });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(repository.rows[0]).toMatchObject({
      status: 'success',
      responseBody: { detailId: 991 },
    });
  });

  it('同键重试直接返回上次结果，不再调用下游', async () => {
    const { service } = build();
    const execute = jest.fn().mockResolvedValue({ detailId: 991 });

    await service.run({ ...base, execute });
    const replay = await service.run({ ...base, execute });

    expect(replay).toEqual({ value: { detailId: 991 }, replayed: true });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('同键但请求体不同视为误用，直接拒绝', async () => {
    const { service } = build();
    const execute = jest.fn().mockResolvedValue({ ok: true });

    await service.run({ ...base, execute });
    await expect(
      service.run({ ...base, requestHash: 'hash-b', execute }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('同一请求仍在处理中时拒绝并发重复提交', async () => {
    const { service, repository } = build();
    let release: (value: unknown) => void = () => undefined;
    const running = service.run({
      ...base,
      execute: () => new Promise((resolve) => (release = resolve)),
    });

    await expect(service.run({ ...base, execute: jest.fn() })).rejects.toBeInstanceOf(
      ConflictException,
    );
    release({ detailId: 1 });
    await running;
    expect(repository.rows[0].status).toBe('success');
  });

  it('上次失败时允许用同一个键重跑', async () => {
    const { service } = build();
    const failed = jest.fn().mockRejectedValue(new Error('妙手 502'));

    await expect(service.run({ ...base, execute: failed })).rejects.toThrow('妙手 502');
    const execute = jest.fn().mockResolvedValue({ detailId: 12 });
    const result = await service.run({ ...base, execute });

    expect(result).toEqual({ value: { detailId: 12 }, replayed: false });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('非法幂等键直接拒绝，避免脏键进索引', async () => {
    const { service } = build();
    await expect(
      service.run({ ...base, key: '键 带 空格', execute: jest.fn() }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
