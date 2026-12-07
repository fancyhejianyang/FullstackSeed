import { BadRequestException, ConflictException } from '@nestjs/common';
import { MiaoshouProductResultService } from './miaoshou-product-result.service';

interface Row {
  id: string;
  resultJson?: string | null;
  images?: string[] | null;
  source?: string;
  version?: number;
  updatedBy?: string;
  updatedAt?: Date;
}

/**
 * 记录式 mock：把 update 的 set 参数、insert 的参数、prune 的 delete 次数都记下来。
 * save 现在统一走 QueryBuilder（为了 version = version + 1 的原子自增），
 * 所以不能再按 repo.update / repo.upsert 断言。
 */
function build(options: { row?: Row | null; affected?: number; duplicateOnInsert?: boolean } = {}) {
  const updates: Record<string, unknown>[] = [];
  const inserts: Record<string, unknown>[] = [];
  const deletes: Record<string, unknown>[] = [];
  let pruneDeletes = 0;
  let row: Row | null = options.row ?? null;

  const repo = {
    findOne: jest.fn(async () => row),
    find: jest.fn(async () => []),
    insert: jest.fn(async (value: Record<string, unknown>) => {
      if (options.duplicateOnInsert) {
        const error = new Error('duplicate') as Error & { code?: string };
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      inserts.push(value);
      row = { ...(value as unknown as Row) };
      return value;
    }),
    delete: jest.fn(async (where: Record<string, unknown>) => {
      deletes.push(where);
      row = null;
      return { affected: 1 };
    }),
    update: jest.fn(async () => ({ affected: 1 })),
    query: jest.fn(async () => []),
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, any> = { kind: '', setValue: null };
      qb.update = () => { qb.kind = 'update'; return qb; };
      qb.delete = () => { qb.kind = 'delete'; return qb; };
      qb.set = (value: Record<string, unknown>) => { qb.setValue = value; updates.push(value); return qb; };
      qb.where = () => qb;
      qb.andWhere = () => qb;
      qb.execute = async () => {
        if (qb.kind === 'delete') { pruneDeletes += 1; return { affected: 0 }; }
        return { affected: options.affected ?? 1 };
      };
      return qb;
    }),
  };

  const service = new MiaoshouProductResultService(repo as never);
  return {
    service,
    repo,
    updates,
    inserts,
    deletes,
    pruneCount: () => pruneDeletes,
  };
}

describe('MiaoshouProductResultService 结果快照', () => {
  describe('batch 批量读取', () => {
    it('key 去重、去空、丢弃过长 key', async () => {
      const { service, repo } = build();
      await service.batch(['a', 'a', '', '  b  ', 'x'.repeat(200)]);

      expect(repo.find).toHaveBeenCalledTimes(1);
      const arg = repo.find.mock.calls[0][0] as any;
      expect(arg.where.id.value ?? arg.where.id._value).toEqual(['a', 'b']);
    });

    it('空入参不发查询', async () => {
      const { service, repo } = build();
      expect(await service.batch([])).toEqual({});
      expect(repo.find).not.toHaveBeenCalled();
    });

    it('坏 JSON 不抛错，按没有结果处理，图片照常返回', async () => {
      const { service, repo } = build();
      repo.find.mockResolvedValue([
        { id: 'k1', resultJson: '{坏数据', images: ['u1', '', 3], updatedAt: new Date(1000) },
      ] as never);

      const out = await service.batch(['k1']);

      expect(out.k1.result).toBeNull();
      expect(out.k1.images).toEqual(['u1']);
      expect(out.k1.updatedAt).toBe(1000);
    });

    it('带回版本号与最后编辑人（前端据此做冲突检查与展示）', async () => {
      const { service, repo } = build();
      repo.find.mockResolvedValue([
        { id: 'k1', resultJson: null, images: [], version: 7, updatedBy: '小吴' },
      ] as never);

      const out = await service.batch(['k1']);

      expect(out.k1.version).toBe(7);
      expect(out.k1.updatedBy).toBe('小吴');
    });
  });

  describe('save 写入分支', () => {
    it('结果 + 图片一起写：一次条件更新，版本自增', async () => {
      const { service, updates } = build({ row: { id: 'k1', version: 2 } });
      const result = await service.save({
        key: 'k1',
        result: { title: '枕头' },
        images: ['u1', 'u1'],
        updatedBy: 'root',
      });

      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatchObject({ images: ['u1'], updatedBy: 'root' });
      expect(typeof (updates[0] as any).version).toBe('function');
      expect(result).toMatchObject({ saved: true, version: 3, updatedBy: 'root' });
    });

    it('只补图片时不带 resultJson，避免把已有结果冲成 null', async () => {
      const { service, updates } = build({ row: { id: 'k1', version: 0 } });
      await service.save({ key: 'k1', images: ['u1'] });

      expect(updates[0]).toMatchObject({ images: ['u1'] });
      expect('resultJson' in (updates[0] as object)).toBe(false);
    });

    it('重跑转换（只有结果）不会清掉已有的生成图', async () => {
      const { service, updates } = build({ row: { id: 'k1', version: 0 } });
      await service.save({ key: 'k1', result: { title: '枕头' } });

      const patch = updates[0] as Record<string, unknown>;
      expect(String(patch.resultJson)).toContain('枕头');
      expect('images' in patch).toBe(false);
    });

    it('行不存在时插入，版本从 0 开始', async () => {
      const { service, inserts } = build({ row: null });
      const result = await service.save({ key: 'k1', result: { a: 1 }, updatedBy: 'root' });

      expect(inserts).toHaveLength(1);
      expect(inserts[0]).toMatchObject({ id: 'k1', version: 0, updatedBy: 'root' });
      expect(result).toMatchObject({ version: 0, saved: true });
    });

    it('并发插入撞主键时退化为更新，不抛 500', async () => {
      const { service, repo } = build({ row: null, duplicateOnInsert: true });
      // 第一次 findOne 返回 null（以为不存在），插入撞主键后重新读一次拿到对方那一行
      repo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'k1', version: 4, updatedBy: '小吴' } as never);
      const result = await service.save({ key: 'k1', result: { a: 1 }, updatedBy: 'root' });

      expect(result).toMatchObject({ saved: true });
      expect(repo.insert).toHaveBeenCalledTimes(1);
    });

    it('结果与图片都为空 = 删除', async () => {
      const { service, repo } = build();
      expect(await service.save({ key: 'k1' })).toMatchObject({ key: 'k1', deleted: true });
      expect(repo.delete).toHaveBeenCalledWith({ id: 'k1' });
    });

    it('缺 key 报 400', async () => {
      const { service } = build();
      await expect(service.save({ result: { a: 1 } })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('结果超过 2MB 拒绝保存', async () => {
      const { service } = build();
      const huge = { blob: 'x'.repeat(2 * 1024 * 1024 + 10) };
      await expect(service.save({ key: 'k1', result: huge })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('save 乐观锁（多人共用）', () => {
    it('版本过期抛 409，并在文案里写明是谁改的', async () => {
      const { service } = build({ row: { id: 'k1', version: 3, updatedBy: '小吴' } });

      await expect(
        service.save({ key: 'k1', result: { a: 1 }, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        service.save({ key: 'k1', result: { a: 1 }, expectedVersion: 1 }),
      ).rejects.toThrow('该商品已被 小吴 修改');
    });

    it('版本一致时正常保存', async () => {
      const { service } = build({ row: { id: 'k1', version: 3, updatedBy: '婷姐' } });

      await expect(
        service.save({ key: 'k1', result: { a: 2 }, expectedVersion: 3 }),
      ).resolves.toMatchObject({ version: 4 });
    });

    it('不带 expectedVersion 时保持旧行为（后写生效），兼容脚本与旧前端', async () => {
      const { service } = build({ row: { id: 'k1', version: 9, updatedBy: '小吴' } });

      await expect(
        service.save({ key: 'k1', result: { a: 3 }, updatedBy: 'root' }),
      ).resolves.toMatchObject({ version: 10 });
    });

    it('条件更新没命中（期间被别人改）时报 409，而不是当成成功', async () => {
      const { service, repo } = build({
        row: { id: 'k1', version: 2, updatedBy: '婷姐' },
        affected: 0,
      });
      // 更新失败后重新读：版本已变成 3
      repo.findOne
        .mockResolvedValueOnce({ id: 'k1', version: 2, updatedBy: '婷姐' } as never)
        .mockResolvedValueOnce({ id: 'k1', version: 3, updatedBy: '小吴' } as never);

      await expect(
        service.save({ key: 'k1', result: { a: 1 }, expectedVersion: 2 }),
      ).rejects.toThrow('该商品已被 小吴 修改');
    });
  });

  describe('remove 删除', () => {
    it('按 key 删除并回报结果', async () => {
      const { service, repo } = build();
      expect(await service.remove('k1')).toEqual({ key: 'k1', deleted: true });
      expect(repo.delete).toHaveBeenCalledWith({ id: 'k1' });
    });

    it('空 key 报 400', async () => {
      const { service } = build();
      await expect(service.remove('')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('pruneIfDue 清理', () => {
    it('一小时窗口内只清理一次', async () => {
      const { service, pruneCount } = build({ row: { id: 'k1', version: 0 } });
      await service.batch(['k1']);
      await service.batch(['k1']);
      await service.save({ key: 'k1', result: { a: 1 } });

      expect(pruneCount()).toBe(1);
    });

    it('清理失败不影响正常保存', async () => {
      const { service, repo } = build({ row: { id: 'k1', version: 0 } });
      repo.query.mockRejectedValue(new Error('table locked'));

      await expect(service.save({ key: 'k1', result: { a: 1 } })).resolves.toMatchObject({ saved: true });
    });
  });
});
