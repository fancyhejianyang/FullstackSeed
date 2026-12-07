import { MiaoshouTemplateAutofillService } from './miaoshou-template-autofill.service';

type Row = Record<string, unknown>;

const NODES = new Map([
  ['7001', { cid: '7001', name: '儿童派对游戏图书', path: '图书 > 儿童读物 > 儿童派对游戏图书', depth: 3, parentCid: '7000', children: [] }],
  ['8001', { cid: '8001', name: '投掷玩具', path: '玩具 > 户外玩具 > 投掷玩具', depth: 3, parentCid: '8000', children: [] }],
  ['9001', { cid: '9001', name: '厨房工具套装', path: '家居、厨房用品 > 厨房用品 > 厨房工具套装', depth: 3, parentCid: '9000', children: [] }],
  ['7482', { cid: '7482', name: '焊接喷嘴尖端清洁工具', path: '工业和科学 > 焊接 > 焊接配件 > 焊接喷嘴尖端清洁工具', depth: 4, parentCid: '7480', children: [] }],
]);

function build(options: { chat?: jest.Mock; rows?: Row[]; nodes?: Map<string, any> } = {}) {
  const repo = {
    find: jest.fn().mockResolvedValue(options.rows ?? []),
    create: jest.fn((input: Row) => input),
    save: jest.fn(async (input: Row) => input),
    update: jest.fn(async () => ({ affected: 1 })),
  };
  const aiConfigs = { findUsableContentCreationConfig: jest.fn().mockResolvedValue({ providerId: 3, model: 'qwen3.7-plus' }) };
  const aiProviders = { callChat: options.chat ?? jest.fn() };
  const categoryTree = {
    loadNodes: jest.fn().mockResolvedValue(options.nodes ?? NODES),
    findLeafCidsByText: jest.fn((_nodes: unknown, text: string) => {
      if (text.includes('游戏')) return ['7001', '8001'];
      if (text.includes('投掷')) return ['8001'];
      if (text.includes('厨房')) return ['9001'];
      return [];
    }),
  };
  const service = new MiaoshouTemplateAutofillService(
    repo as never,
    aiConfigs as never,
    aiProviders as never,
    categoryTree as never,
  );
  return { service, repo, aiProviders, categoryTree };
}

/** 一个可跨多次 generate 复用同一份存储的 repo：用来验证重复触发不建重复模板 */
function buildWithStore(rows: Row[], chat: jest.Mock) {
  const aiConfigs = { findUsableContentCreationConfig: jest.fn().mockResolvedValue({ providerId: 3, model: 'qwen3.7-plus' }) };
  const aiProviders = { callChat: chat };
  const categoryTree = { loadNodes: jest.fn().mockResolvedValue(NODES) };
  const repo = {
    find: jest.fn(async () => rows),
    create: jest.fn((input: Row) => input),
    save: jest.fn(async (input: Row) => { rows.push(input); return input; }),
    update: jest.fn(async (criteria: { id: string }, patch: Row) => {
      const row = rows.find((item) => item.id === criteria.id);
      if (row) Object.assign(row, patch);
      return { affected: 1 };
    }),
  };
  const service = new MiaoshouTemplateAutofillService(
    repo as never, aiConfigs as never, aiProviders as never, categoryTree as never,
  );
  return { service, repo, rows };
}

function draft(key: string, extra: Row = {}): Row {
  return {
    key,
    category: '投掷玩具',
    categoryKeywords: '投掷玩具 户外 玩具 游戏',
    keywordsEn: 'throwing game, outdoor toy, ring toss',
    titleRule: '写清产品名、材质与数量。',
    imagePrompt: '保持商品本体不变，纯白背景。',
    carousel: ['白底主图'],
    ...extra,
  };
}

const answerOf = (templates: Row[]) => JSON.stringify({ templates });

const ANSWER = JSON.stringify({
  templates: [
    {
      key: 'a',
      category: '投掷玩具',
      categoryKeywords: '投掷玩具 户外 玩具 游戏',
      keywordsEn: 'throwing game, outdoor toy, ring toss',
      titleRule: '写清产品名、材质、适用场景与数量，100 字符内，不写促销词。',
      imagePrompt: '保持商品形状与颜色不变，纯白背景，柔和棚拍光，主体占画面 80%。',
      carousel: ['白底主图', '户外场景', '细节特写'],
    },
    {
      key: 'b',
      category: '厨房工具套装',
      categoryKeywords: '厨房工具套装 厨房 工具',
      titleRule: '写清材质与用途，100 字符内。',
      imagePrompt: '保持商品本体不变，浅灰背景。',
      carousel: ['白底主图'],
    },
  ],
});

describe('MiaoshouTemplateAutofillService', () => {
  it('按商品生成模板：类目定位到末级 cid 并落库', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: true, answer: ANSWER });
    const { service, repo, categoryTree } = build({ chat });

    const result = await service.generate({
      aiConfigId: 1,
      items: [
        { key: 'a', title: 'Inflatable Reindeer Horn Throwing Game' },
        { key: 'b', title: 'Durable Plastic Can Openers' },
      ],
    });

    expect(result.created).toBe(2);
    expect(result.reused).toBe(0);
    expect(result.templates[0]).toMatchObject({ key: 'a', templateId: 'auto-8001', categoryId: '8001', source: 'ai-generated' });
    expect(result.templates[1]).toMatchObject({ key: 'b', templateId: 'auto-9001', categoryId: '9001' });
    // 类目定位是本地按类目名打分完成的，不再走关键词预筛
    expect(categoryTree.findLeafCidsByText).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledTimes(2);
    // 中英关键词要落成别名，否则英文标题以后还是只能问模型
    const saved = repo.save.mock.calls[0][0] as Row;
    expect(saved.aliases).toEqual(
      expect.arrayContaining(['throwing game', 'outdoor toy', 'ring toss', '投掷玩具']),
    );
    // 一套 = 8 张（1688 七槽 + 项目尺寸图）：模型给的旧 6 条会被整套替换
    const carousels = saved.carouselPrompts as Array<{ name?: string; prompt: string }>;
    expect(carousels).toHaveLength(8);
    expect(carousels.map((item) => item.name)).toEqual([
      '白底主图', '主图1', '主图2', '细节1', '细节2', '场景1', '场景2', '尺寸图',
    ]);
    expect(carousels.every((item) => /【1688套图｜|【项目尺寸图】/.test(item.prompt))).toBe(true);
  });

  it('类目路径里撞到泛词不再导致错类目，宁可留空', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({
        templates: [{
          key: 'g', category: '汽车清洁刷', categoryKeywords: '汽车 清洁 洗车',
          titleRule: '写清品名', imagePrompt: '保持本体不变', carousel: ['白底'],
        }],
      }),
    });
    const { service } = build({ chat });

    const result = await service.generate({
      aiConfigId: 1,
      items: [{ key: 'g', title: 'Car Cleaning Brush Set' }],
    });

    // 「清洁」在 7482 的路径里出现过，但类目名完全不相关 → 不采用
    expect(result.templates[0].categoryId).toBe('');
  });

  it('商品自己就是书籍类时，不跳过图书类目', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({
        templates: [{
          key: 'b', category: '儿童派对游戏图书', categoryKeywords: '儿童派对游戏图书 绘本',
          titleRule: '写清书名', imagePrompt: '保持封面不变', carousel: ['白底'],
        }],
      }),
    });
    const { service } = build({ chat });

    const result = await service.generate({
      aiConfigId: 1,
      items: [{ key: 'b', title: '儿童派对游戏图书 绘本 益智游戏书' }],
    });

    expect(result.templates[0].categoryId).toBe('7001');
  });

  it('同 cid 已有模板时直接复用，不重复建', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: true, answer: ANSWER });
    const { service, repo } = build({
      chat,
      rows: [{ id: 'auto-8001', name: 'AI · 玩具/派对游戏', categoryId: '8001', categoryName: '投掷玩具' }],
    });

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'a', title: 'Reindeer Horn Throwing Game' }] });

    expect(result.reused).toBe(1);
    expect(result.created).toBe(0);
    expect(result.templates[0]).toMatchObject({ templateId: 'auto-8001', source: 'reused' });
    expect(repo.save).not.toHaveBeenCalled();
    // 复用不是空操作：这次商品带来的新说法并进已有模板，下次同类商品本地就能命中
    expect(repo.update).toHaveBeenCalledWith(
      { id: 'auto-8001' },
      expect.objectContaining({ aliases: expect.arrayContaining(['throwing game', '投掷玩具']) }),
    );
    expect((result.templates[0].template as Row).aliases).toEqual(expect.arrayContaining(['throwing game', 'ring toss']));
  });

  it('类目树里定位不到 cid 时仍然建模板，标记为待 AI 选类目', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({
        templates: [{
          key: 'c', category: '宠物美容', categoryKeywords: '宠物 美容 梳子',
          titleRule: '写清用途', imagePrompt: '保持本体不变', carousel: ['白底'],
        }],
      }),
    });
    const { service } = build({ chat });

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'c', title: 'Cat Grooming Massage Brush' }] });

    expect(result.templates[0].categoryId).toBe('');
    expect(result.templates[0].confidence).toBe(0.6);
    expect(result.templates[0].reason).toMatch(/没定位到末级类目/);
  });

  it('品类词被末级类目名包含且覆盖足够时命中', async () => {
    const nodes = new Map([
      ['a1', { cid: 'a1', name: '汽车清洁漆面', path: '汽车用品 > 汽车清洁 > 汽车清洁漆面', depth: 3, parentCid: 'a0', children: [] }],
      ['a2', { cid: 'a2', name: '焊接喷嘴尖端清洁工具', path: '工业 > 焊接 > 焊接喷嘴尖端清洁工具', depth: 3, parentCid: 'a3', children: [] }],
    ]);
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({ templates: [{
        key: 'c1', category: '汽车清洁', categoryKeywords: '汽车清洁 洗车',
        titleRule: '写清品名', imagePrompt: '保持本体', carousel: ['白底'],
      }] }),
    });
    const { service } = build({ chat, nodes });

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'c1', title: 'Car Cleaning Kit' }] });
    expect(result.templates[0].categoryId).toBe('a1');
  });

  it('末级类目名被更具体的品类词包含时也命中', async () => {
    const nodes = new Map([
      ['d1', { cid: 'd1', name: '门把手', path: '家居装修 > 五金 > 门把手', depth: 3, parentCid: 'd0', children: [] }],
      ['d2', { cid: 'd2', name: '圣诞袜、节日装饰袜', path: '节日装饰 > 圣诞袜、节日装饰袜', depth: 2, parentCid: 'd3', children: [] }],
    ]);
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({ templates: [{
        key: 'c2', category: '圣诞门把手套', categoryKeywords: '门把手 圣诞 装饰',
        titleRule: '写清品名', imagePrompt: '保持本体', carousel: ['白底'],
      }] }),
    });
    const { service } = build({ chat, nodes });

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'c2', title: 'Christmas Door Handle Covers' }] });
    expect(result.templates[0].categoryId).toBe('d1');
  });

  it('两个末级类目得分接近时留空，不硬猜', async () => {
    const nodes = new Map([
      ['e1', { cid: 'e1', name: '布艺收纳袋', path: '家居 > 收纳 > 布艺收纳袋', depth: 3, parentCid: 'e0', children: [] }],
      ['e2', { cid: 'e2', name: '布艺收纳盒', path: '家居 > 收纳 > 布艺收纳盒', depth: 3, parentCid: 'e0', children: [] }],
    ]);
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({ templates: [{
        key: 'c3', category: '布艺收纳', categoryKeywords: '布艺收纳',
        titleRule: '写清品名', imagePrompt: '保持本体', carousel: ['白底'],
      }] }),
    });
    const { service } = build({ chat, nodes });

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'c3', title: 'Fabric Storage Bag' }] });
    expect(result.templates[0].categoryId).toBe('');
  });

  it('模型漏返回某个商品时跳过它，不影响其余商品', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: true, answer: ANSWER });
    const { service } = build({ chat });

    const result = await service.generate({
      aiConfigId: 1,
      items: [{ key: 'a', title: 'Reindeer Horn' }, { key: 'missing', title: 'Something' }],
    });

    expect(result.templates.map((item) => item.key)).toEqual(['a']);
  });

  it('模型调用失败时抛错，由调用方决定是否降级', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: 'Arrearage' });
    const { service } = build({ chat });

    await expect(service.generate({ aiConfigId: 1, items: [{ key: 'a', title: 'X' }] })).rejects.toThrow(/Arrearage/);
  });

  it('没有 aiConfigId 或空入参时不发请求', async () => {
    const chat = jest.fn();
    const { service, repo } = build({ chat });

    expect(await service.generate({ items: [{ key: 'a', title: 'X' }] })).toEqual({ templates: [], created: 0, reused: 0 });
    expect(await service.generate({ aiConfigId: 1, items: [] })).toEqual({ templates: [], created: 0, reused: 0 });
    expect(chat).not.toHaveBeenCalled();
    expect(repo.find).not.toHaveBeenCalled();
  });

  // ---- 幂等：同一品类反复触发生成，只允许建一套模板 ----

  it('有 cid 的品类重复触发只建一次，第二次直接复用', async () => {
    const chat = jest.fn()
      .mockResolvedValueOnce({ isSuccess: true, answer: answerOf([draft('a')]) })
      .mockResolvedValueOnce({ isSuccess: true, answer: answerOf([draft('a')]) });
    const { service, repo, rows } = buildWithStore([], chat);
    const input = [{ key: 'a', title: 'Reindeer Horn Throwing Game' }];

    const first = await service.generate({ aiConfigId: 1, items: input });
    expect(first.created).toBe(1);
    expect(rows).toHaveLength(1);

    const second = await service.generate({ aiConfigId: 1, items: input });
    expect(second.created).toBe(0);
    expect(second.reused).toBe(1);
    expect(second.templates[0].templateId).toBe(first.templates[0].templateId);
    expect(rows).toHaveLength(1); // 库里始终一条
    expect(repo.save).toHaveBeenCalledTimes(1);
  });

  it('空类目（定位不到 cid）重复触发也只建一次，用确定性 id 而非随机 id', async () => {
    const catDraft = draft('c', { category: '宠物美容', categoryKeywords: '宠物 美容 梳子', keywordsEn: 'cat brush, pet grooming brush' });
    const chat = jest.fn()
      .mockResolvedValueOnce({ isSuccess: true, answer: answerOf([catDraft]) })
      .mockResolvedValueOnce({ isSuccess: true, answer: answerOf([catDraft]) });
    const { service, repo, rows } = buildWithStore([], chat);
    const input = [{ key: 'c', title: 'Cat Grooming Massage Brush' }];

    const first = await service.generate({ aiConfigId: 1, items: input });
    expect(first.templates[0].categoryId).toBe('');
    expect(first.templates[0].templateId).toMatch(/^auto-k-[0-9a-f]{12}$/);

    await service.generate({ aiConfigId: 1, items: input });
    expect(rows).toHaveLength(1);
    expect(repo.save).toHaveBeenCalledTimes(1);
  });

  it('同批次内两个同品类商品只建一套模板', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: answerOf([draft('a'), draft('b')]),
    });
    const { service, rows } = buildWithStore([], chat);
    const result = await service.generate({
      aiConfigId: 1,
      items: [
        { key: 'a', title: 'Throwing Game Red' },
        { key: 'b', title: 'Throwing Game Blue' },
      ],
    });

    expect(result.created).toBe(1);
    expect(result.templates[0].templateId).toBe(result.templates[1].templateId);
    expect(rows).toHaveLength(1);
  });

  it('措辞变了但两个强别名重叠时复用已有 auto 模板', async () => {
    const existing: Row = {
      id: 'auto-8001', name: 'AI · 玩具', categoryId: '8001', categoryName: '投掷玩具',
      aliases: ['throwing game', 'outdoor toy', 'ring toss'],
    };
    const changed = draft('a', { keywordsEn: 'throwing game, outdoor toy, ring toss game' });
    const chat = jest.fn().mockResolvedValue({ isSuccess: true, answer: answerOf([changed]) });
    const { service, repo } = buildWithStore([existing], chat);

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'a', title: 'Backyard Ring Toss Set' }] });
    expect(result.reused).toBe(1);
    expect(result.templates[0].templateId).toBe('auto-8001');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('只有一个别名重叠时不同品类不误合并', async () => {
    const existing: Row = {
      id: 'auto-8001', name: 'AI · 玩具', categoryId: '8001', categoryName: '投掷玩具',
      aliases: ['throwing game', 'outdoor toy', 'ring toss'],
    };
    // 只有 outdoor toy 一个别名重叠，类目树也定位不到 cid → 应新建而非误并
    const other = draft('b', { category: '厨房工具', categoryKeywords: '厨房 工具', keywordsEn: 'outdoor toy, can opener' });
    const chat = jest.fn().mockResolvedValue({ isSuccess: true, answer: answerOf([other]) });
    const { service, rows } = buildWithStore([existing], chat);

    const result = await service.generate({ aiConfigId: 1, items: [{ key: 'b', title: 'Stainless Can Opener' }] });
    expect(result.created).toBe(1);
    expect(result.templates[0].templateId).not.toBe('auto-8001');
    expect(rows).toHaveLength(2);
  });
});
