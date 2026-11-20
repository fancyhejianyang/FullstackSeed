import { AiMaterial } from './entities/ai-material.entity';
import { MaterialGenerationTask } from './entities/material-generation-task.entity';
import { AiMaterialsService } from './ai-materials.service';

function material(id = 1): AiMaterial {
  return {
    id,
    userId: 7,
    prompt: `素材 ${id}`,
    styleKey: 'original',
    customStyle: null,
    aiConfigId: 3,
    generationMode: 'textToImage',
    mediaType: 'image',
    currentMediaType: null,
    videoResolution: '720P',
    videoRatio: 'adaptive',
    videoDuration: 5,
    referenceFileId: null,
    referenceImageUrl: null,
    referenceMedia: null,
    currentFileId: null,
    currentImageUrl: null,
    version: 1,
    generationRevision: 0,
    generationStatus: 'idle',
    generationError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };
}

describe('AI 素材生成队列', () => {
  it('提交时进入 pending 且不提前占用用户执行锁', async () => {
    const row = material();
    const transactionalMaterials = {
      findOne: jest.fn().mockResolvedValue({ ...row }),
      save: jest.fn((value: AiMaterial) => Promise.resolve(value)),
    };
    const transactionalTasks = {
      create: jest.fn((value: Partial<MaterialGenerationTask>) => value),
      save: jest.fn((value: Partial<MaterialGenerationTask>) =>
        Promise.resolve({
          ...value,
          id: 11,
          createdAt: new Date(),
        } as MaterialGenerationTask),
      ),
    };
    const manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === AiMaterial ? transactionalMaterials : transactionalTasks,
      ),
    };
    const tasks = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        transaction: jest.fn(
          (callback: (value: typeof manager) => Promise<unknown>) =>
            callback(manager),
        ),
      },
    };
    const service = new AiMaterialsService(
      { findOne: jest.fn().mockResolvedValue(row) } as never,
      tasks as never,
      {} as never,
      {
        findUsableImageGenerationConfig: jest.fn().mockResolvedValue({
          id: 3,
          name: '生图配置',
          providerId: 5,
          providerName: '供应商',
          model: 'image-model',
          systemPrompt: null,
        }),
      } as never,
      {
        resolveMediaTarget: jest.fn().mockResolvedValue({
          protocol: 'openai',
        }),
      } as never,
      {} as never,
    );

    const result = await service.submit(
      row.id,
      { version: row.version, requestId: 'queue-request-1' },
      row.userId,
    );

    expect(result.status).toBe('pending');
    expect(transactionalTasks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'pending',
        activeMaterialId: row.id,
        activeUserId: null,
      }),
    );
  });

  it('领取最早可执行任务时才占用用户执行锁', async () => {
    const task = {
      id: 21,
      userId: 7,
      materialId: 2,
      status: 'pending',
      snapshot: { mediaType: 'image' },
    } as MaterialGenerationTask;
    const queryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(task),
    };
    const tasks = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const materials = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
    const service = new AiMaterialsService(
      materials as never,
      tasks as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const runner = service as unknown as {
      run(taskId: number): Promise<void>;
    };
    const run = jest.spyOn(runner, 'run').mockResolvedValue(undefined);

    await service.tick();

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('active_task.activeUserId = task.userId'),
      { executionStatuses: ['running', 'storing'] },
    );
    expect(tasks.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: task.id, status: 'pending' }),
      expect.objectContaining({
        status: 'running',
        activeUserId: task.userId,
      }),
    );
    expect(run).toHaveBeenCalledWith(task.id);
  });
});

/**
 * 生成图是「即用即丢」的临时中转图：写入妙手后只保留若干天。
 * 清理必须先释放素材的文件引用，再交给统一清理器删盘，不能直接按目录删。
 */
describe('过期生成图清理', () => {
  function build(expired: Array<{ id: number; userId: number }>) {
    const materials = { find: jest.fn().mockResolvedValue(expired) };
    const managedFiles = {
      cleanupPreview: jest.fn().mockResolvedValue({ fileIds: [3, 4] }),
      cleanup: jest.fn().mockResolvedValue({ deleted: 2, failed: 0 }),
    };
    const service = new AiMaterialsService(
      materials as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      managedFiles as never,
    );
    const remove = jest
      .spyOn(service, 'remove')
      .mockImplementation(async () => ({ id: 0 }));
    return { service, materials, managedFiles, remove };
  }

  it('保留天数设为 0 时完全不扫描，清理开关可关闭', async () => {
    const { service, materials } = build([]);
    expect(await service.sweepExpired(0)).toEqual({ removed: 0, files: 0 });
    expect(materials.find).not.toHaveBeenCalled();
  });

  it('过期素材逐个软删，再把无引用文件交给统一清理器', async () => {
    const { service, remove, managedFiles } = build([
      { id: 1, userId: 7 },
      { id: 2, userId: 7 },
    ]);
    expect(await service.sweepExpired(3)).toEqual({ removed: 2, files: 2 });
    expect(remove).toHaveBeenCalledTimes(2);
    expect(managedFiles.cleanupPreview).toHaveBeenCalledWith('ai-materials', 200);
    expect(managedFiles.cleanup).toHaveBeenCalledWith([3, 4], 'ai-materials');
  });

  it('个别素材仍在生成删不掉时，其它素材照常清理', async () => {
    const { service, remove } = build([
      { id: 1, userId: 7 },
      { id: 2, userId: 7 },
    ]);
    remove
      .mockRejectedValueOnce(new Error('素材正在生成'))
      .mockImplementationOnce(async () => ({ id: 2 }));
    expect(await service.sweepExpired(3)).toEqual({ removed: 1, files: 2 });
  });
});

describe('创建素材：两段短事务（消除批量图生图死锁）', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64',
  );

  function build(stageFails = false) {
    let transactionCalls = 0;
    // 事务内 repository：第一段 save(建行)，第二段 findOne+save(更新引用)。
    const transactionalMaterials = {
      create: jest.fn((value: Partial<AiMaterial>) => ({ ...value, id: 71 })),
      save: jest.fn((value: AiMaterial) => Promise.resolve({ ...value })),
      findOne: jest.fn().mockResolvedValue({ ...material(71) }),
    };
    const manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === AiMaterial ? transactionalMaterials : {},
      ),
    };
    const materials = {
      manager: {
        transaction: jest.fn(
          (callback: (value: typeof manager) => Promise<unknown>) => {
            transactionCalls += 1;
            return callback(manager);
          },
        ),
      },
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const stagedFile = { id: 91, publicUrl: 'https://cdn.test/ref.png' };
    const managedFiles = {
      stageAndStore: jest
        .fn()
        .mockImplementation(async () => {
          if (stageFails) throw new Error('文件写入失败');
          return stagedFile;
        }),
      replaceMaterialSourceReference: jest.fn().mockResolvedValue(undefined),
    };
    const configs = {
      findUsableImageGenerationConfig: jest.fn().mockResolvedValue({
        id: 3,
        name: '图生图配置',
        providerId: 5,
        providerName: '供应商',
        model: 'image-model',
        systemPrompt: null,
      }),
    };
    const providers = {
      resolveMediaTarget: jest.fn().mockResolvedValue({ protocol: 'dashscope' }),
    };
    const service = new AiMaterialsService(
      materials as never,
      {} as never,
      {} as never,
      configs as never,
      providers as never,
      managedFiles as never,
    );
    return {
      service,
      materials,
      managedFiles,
      transactionalMaterials,
      getTransactionCalls: () => transactionCalls,
      stagedFile,
    };
  }

  const dto = {
    prompt: '一只猫',
    styleKey: 'original' as const,
    aiConfigId: 3,
    generationMode: 'imageToImage' as const,
  };
  const reference = {
    buffer: png,
    size: png.length,
    originalname: 'ref.png',
    mimetype: 'image/png',
  } as never;

  it('成功时分两段事务，文件存储在事务外，引用字段正确回写', async () => {
    const ctx = build(false);
    const result = await ctx.service.create(dto, 7, reference);

    // 两段独立短事务，而非原来的一段长事务。
    expect(ctx.getTransactionCalls()).toBe(2);
    // 文件存储被调用一次，且引用替换发生在第二段事务。
    expect(ctx.managedFiles.stageAndStore).toHaveBeenCalledTimes(1);
    expect(ctx.managedFiles.replaceMaterialSourceReference).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        materialId: 71,
        newFileId: ctx.stagedFile.id,
      }),
    );
    // 返回结构与原实现一致。
    expect(result.referenceFileId).toBe(ctx.stagedFile.id);
    expect(result.referenceImageUrl).toBe(ctx.stagedFile.publicUrl);
    expect(result.currentMediaUrl).toBe(result.currentImageUrl);
    expect(ctx.materials.softDelete).not.toHaveBeenCalled();
  });

  it('文件存储失败时软删已建素材，不进入第二段引用事务', async () => {
    const ctx = build(true);
    await expect(ctx.service.create(dto, 7, reference)).rejects.toThrow(
      '文件写入失败',
    );
    // 仅第一段建行事务，未进入引用替换。
    expect(ctx.getTransactionCalls()).toBe(1);
    expect(ctx.managedFiles.replaceMaterialSourceReference).not.toHaveBeenCalled();
    // 清理了第一段创建的孤立素材。
    expect(ctx.materials.softDelete).toHaveBeenCalledWith({ id: 71, userId: 7 });
  });
});
