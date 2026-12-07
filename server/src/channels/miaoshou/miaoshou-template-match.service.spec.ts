import { MiaoshouTemplateMatchService } from './miaoshou-template-match.service';

type Row = Record<string, unknown>;

const TEMPLATES: Row[] = [
  {
    id: 'img-pen-holder',
    name: '笔筒',
    categoryName: '笔筒',
    categoryPath: '办公用品 > 日常办公用品 > 办公桌面用品 > 桌面用品整理组合 > 笔筒',
    groupName: '办公',
    boundCategories: [{ cid: '1014', name: '笔筒', path: '办公用品 > 日常办公用品 > 办公桌面用品 > 笔筒' }],
  },
  {
    id: 'img-necklace',
    name: '饰品 · 吊坠项链',
    categoryName: '女士时尚吊坠项链',
    categoryPath: '服装、鞋靴和珠宝饰品 > 女士时尚 > 女士饰品 > 女士项链 > 女士时尚吊坠项链',
    groupName: '饰品配件',
    boundCategories: [{ cid: '29542', name: '女士时尚吊坠项链', path: '服装、鞋靴和珠宝饰品 > 女士饰品 > 女士时尚吊坠项链' }],
  },
  {
    id: 'img-trash-bin',
    name: '家居收纳 · 垃圾桶',
    categoryName: '垃圾桶',
    categoryPath: '家居、厨房用品 > 家居收纳 > 垃圾桶',
    groupName: '家居收纳',
    boundCategories: [{ cid: '54156', name: '垃圾桶', path: '家居、厨房用品 > 家居收纳 > 垃圾桶' }],
  },
  {
    id: 'img-figurine',
    name: '家居摆件 · 仿真模型',
    categoryName: '雕像摆件',
    categoryPath: '家居、厨房用品 > 家居装饰 > 家居装饰品 > 雕像摆件',
    groupName: '家居摆件',
    boundCategories: [{ cid: '12140', name: '雕像摆件', path: '家居、厨房用品 > 家居装饰 > 家居装饰品 > 雕像摆件' }],
  },
];

function build(options: {
  rows?: Row[];
  chat?: jest.Mock;
  hasConfig?: boolean;
} = {}) {
  const repo = { find: jest.fn().mockResolvedValue(options.rows ?? TEMPLATES) };
  const aiConfigs = {
    findUsableContentCreationConfig: options.hasConfig === false
      ? jest.fn().mockRejectedValue(new Error('没有可用配置'))
      : jest.fn().mockResolvedValue({ providerId: 3, model: 'qwen3.7-plus' }),
  };
  const aiProviders = { callChat: options.chat ?? jest.fn() };
  const service = new MiaoshouTemplateMatchService(repo as never, aiConfigs as never, aiProviders as never);
  return { service, repo, aiProviders, aiConfigs };
}

describe('MiaoshouTemplateMatchService', () => {
  it('中文标题命中类目名时直接判定，不调用模型', async () => {
    const chat = jest.fn();
    const { service } = build({ chat });

    const { matches, usedAi } = await service.match({
      aiConfigId: 7,
      items: [{ key: 'a', title: '创意多功能塑料笔筒桌面收纳盒 学生办公室整理' }],
    });

    expect(usedAi).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    expect(matches[0]).toMatchObject({ key: 'a', templateId: 'img-pen-holder', source: 'keyword' });
    expect(matches[0].confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('长中文标题靠双字子串命中类目名（摆件 → 雕像摆件）', async () => {
    const { service } = build();

    const { matches } = await service.match({
      items: [{ key: 'z', title: '跨境仿真松狮刺猬红狐白尾鹿大象狮子老虎鳄鱼狼野生动物模型摆件' }],
    });

    expect(matches[0]).toMatchObject({ templateId: 'img-figurine', source: 'keyword' });
    expect(matches[0].confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('妙手英文标题规则匹配不到，交给模型判定并回填模板名', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({
        matches: [{ key: 'b', templateId: 'img-trash-bin', confidence: 0.82, reason: 'Dual-bin trash can' }],
      }),
    });
    const { service } = build({ chat });

    const { matches, usedAi } = await service.match({
      aiConfigId: 7,
      items: [{ key: 'b', title: 'Dual-Bin Retro Wine Glass Trash Can with Push-Button Lid', cateList: ['Home & Kitchen'] }],
    });

    expect(usedAi).toBe(true);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(matches[0]).toMatchObject({
      key: 'b',
      templateId: 'img-trash-bin',
      templateName: '家居收纳 · 垃圾桶',
      confidence: 0.82,
      source: 'ai',
    });
  });

  it('模型给了模板库外的 id 时按未匹配处理，避免前端拿去查空模板', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: '```json\n{"matches":[{"key":"c","templateId":"tpl-does-not-exist","confidence":0.9}]}\n```',
    });
    const { service } = build({ chat });

    const { matches } = await service.match({ aiConfigId: 7, items: [{ key: 'c', title: 'Something Else Entirely' }] });

    expect(matches[0]).toMatchObject({ key: 'c', templateId: '', confidence: 0, source: 'none' });
  });

  it('模型返回空 matches 时每个商品都有兜底结果，不会漏行', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: true, answer: '{"matches":[]}' });
    const { service } = build({ chat });

    const { matches } = await service.match({
      aiConfigId: 7,
      items: [{ key: 'd', title: 'Unknown product' }, { key: 'e', title: 'Another unknown' }],
    });

    expect(matches.map((item) => item.key)).toEqual(['d', 'e']);
    expect(matches.every((item) => item.templateId === '' && item.source === 'none')).toBe(true);
  });

  it('模型调用失败时退回关键词结果，不抛错打断批量处理', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: '欠费' });
    const { service } = build({ chat });

    const { matches } = await service.match({ aiConfigId: 7, items: [{ key: 'f', title: 'Mystery Box' }] });

    expect(matches).toHaveLength(1);
    expect(matches[0].templateId).toBe('');
    expect(matches[0].reason).toMatch(/模型判定失败/);
  });

  it('未传 aiConfigId 时只走关键词，返回低置信度说明', async () => {
    const chat = jest.fn();
    const { service } = build({ chat });

    const { matches, usedAi } = await service.match({
      items: [{ key: 'g', title: '女士时尚吊坠项链 锁骨链' }],
    });

    expect(usedAi).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    expect(matches[0].templateId).toBe('img-necklace');
  });

  it('useAi=false 时不调用模型', async () => {
    const chat = jest.fn();
    const { service } = build({ chat });

    await service.match({ aiConfigId: 7, useAi: false, items: [{ key: 'h', title: 'Unknown' }] });
    expect(chat).not.toHaveBeenCalled();
  });

  it('两个模板同样像时置信度打折，宁可交给模型也不硬猜', async () => {
    const rows: Row[] = [
      { id: 't1', name: '收纳', categoryName: '收纳盒', categoryPath: '家居 > 收纳盒', groupName: '家居', boundCategories: [] },
      { id: 't2', name: '收纳', categoryName: '收纳盒', categoryPath: '家居 > 收纳盒', groupName: '家居', boundCategories: [] },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({ items: [{ key: 'i', title: '收纳盒 塑料 桌面' }] });

    expect(matches[0].confidence).toBeLessThan(0.55);
  });

  it('模板库为空时返回空匹配而不是报错', async () => {
    const { service } = build({ rows: [] });

    const { matches } = await service.match({ items: [{ key: 'j', title: '笔筒' }] });
    expect(matches[0]).toMatchObject({ key: 'j', templateId: '', source: 'none' });
  });

  it('账号欠费后短时间熔断，不再每批都白跑一次模型调用', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: 'Arrearage: account not in good standing' });
    const { service } = build({ chat });

    await service.match({ aiConfigId: 7, items: [{ key: 'k1', title: 'Unknown A' }] });
    await service.match({ aiConfigId: 7, items: [{ key: 'k2', title: 'Unknown B' }] });

    expect(chat).toHaveBeenCalledTimes(1);
  });

  it('弱命中只给建议模板，不返回 templateId（避免预匹配把它钉死）', async () => {
    const { service } = build();

    const { matches } = await service.match({
      items: [{ key: 'w', title: '吊坠 配饰 女款' }],
    });

    expect(matches[0].templateId).toBe('');
    expect(matches[0].source).toBe('none');
    expect(matches[0].confidence).toBeLessThan(0.55);
    expect(matches[0].suggestedTemplateId).toBe('img-necklace');
  });

  it('useAi=false 的预匹配同样不给弱命中发 templateId', async () => {
    const { service } = build();

    const { matches } = await service.match({
      aiConfigId: 7,
      useAi: false,
      items: [{ key: 'w2', title: '吊坠 配饰 女款' }],
    });

    expect(matches[0].templateId).toBe('');
    expect(matches[0].suggestedTemplateId).toBe('img-necklace');
  });

  it('模型判定失败时不会把弱命中升级成模板', async () => {
    const chat = jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: '网络超时' });
    const { service } = build({ chat });

    const { matches } = await service.match({
      aiConfigId: 7,
      items: [{ key: 'w3', title: '吊坠 配饰 女款' }],
    });

    expect(matches[0].templateId).toBe('');
    expect(matches[0].reason).toMatch(/模型判定失败/);
  });

  it('模型给了模板 id 但置信度不足时不固定类目', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: JSON.stringify({ matches: [{ key: 'l', templateId: 'img-trash-bin', confidence: 0.3, reason: '可能是垃圾桶' }] }),
    });
    const { service } = build({ chat });

    const { matches } = await service.match({ aiConfigId: 7, items: [{ key: 'l', title: 'Something Like A Bin' }] });

    expect(matches[0]).toMatchObject({ templateId: '', confidence: 0, source: 'none' });
    expect(matches[0].reason).toMatch(/置信度/);
  });

  it('通用类目名「其他 / 通用」不作为命中依据', async () => {
    const rows: Row[] = [
      {
        id: 'generic',
        name: '通用模板',
        categoryName: '其他',
        categoryPath: '家居、厨房用品 > 其他',
        groupName: '通用模板',
        boundCategories: [{ cid: '1', name: '其他', path: '家居、厨房用品 > 其他' }],
      },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({ items: [{ key: 'n', title: '本产品可用于其他地方，通用配件' }] });

    expect(matches[0]).toMatchObject({ templateId: '', source: 'none' });
    expect(matches[0].suggestedTemplateId).toBeUndefined();
  });

  it('括号里的具体品类仍能正常命中', async () => {
    const rows: Row[] = [
      {
        id: 'cat-brush',
        name: 'AI · 宠物用品',
        categoryName: '其他（猫梳理美容用具）',
        categoryPath: '宠物用品 > 猫用品 > 猫梳理美容用具 > 其他（猫梳理美容用具）',
        groupName: 'AI 生成',
        boundCategories: [{ cid: '1560', name: '其他（猫梳理美容用具）', path: '宠物用品 > 猫用品 > 猫梳理美容用具' }],
      },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({ items: [{ key: 'p', title: '猫梳理美容用具 宠物清洁刷' }] });

    expect(matches[0]).toMatchObject({ templateId: 'cat-brush', source: 'keyword' });
    expect(matches[0].confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('英文模板名与英文标题大小写不敏感', async () => {
    const rows: Row[] = [
      {
        id: 'phone-case',
        name: 'Phone Case',
        categoryName: 'Phone Case',
        categoryPath: '3C > Phone Case',
        groupName: '3C',
        boundCategories: [],
      },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({ items: [{ key: 'q', title: 'phone case for iphone 15' }] });

    expect(matches[0]).toMatchObject({ templateId: 'phone-case', source: 'keyword' });
  });

  it('过弱的巧合命中不给建议模板，避免误导', async () => {
    const rows: Row[] = [
      {
        id: 'soft-only',
        name: '宠物用品',
        categoryName: '猫梳',
        categoryPath: '宠物用品 > 猫梳',
        groupName: 'AI 生成',
        boundCategories: [],
      },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({ items: [{ key: 'n2', title: '宠物 保温罩' }] });

    expect(matches[0].templateId).toBe('');
    expect(matches[0].suggestedTemplateId).toBeUndefined();
  });

  it('模板别名（英文同义词）让英文标题在本地命中，不再每次问模型', async () => {
    const rows: Row[] = [
      {
        id: 'pet-brush',
        name: 'AI · 宠物美容',
        categoryName: '其他（猫梳理美容用具）',
        categoryPath: '宠物用品 > 猫用品 > 猫梳理美容用具',
        groupName: 'AI 生成',
        boundCategories: [],
        aliases: ['cat grooming', 'grooming brush', 'pet brush'],
      },
    ];
    const chat = jest.fn();
    const { service } = build({ rows, chat });

    const { matches, usedAi } = await service.match({
      useAi: false,
      items: [{ key: 'alias', title: '1pc Cat Grooming Massage Brush for pets' }],
    });

    expect(usedAi).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    expect(matches[0]).toMatchObject({ templateId: 'pet-brush', source: 'keyword' });
    expect(matches[0].confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('英文散词别名只是弱线索，不能把无关商品定档', async () => {
    const rows: Row[] = [
      {
        id: 'door-cover',
        name: 'AI · 圣诞门把手套',
        categoryName: '圣诞门把手套',
        categoryPath: '节日装饰 > 门把手套',
        groupName: 'AI 生成',
        boundCategories: [],
        aliases: ['christmas', 'covers', 'door', 'handle'],
      },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({
      useAi: false,
      items: [{ key: 'weak-alias', title: 'Red Santa Hat Chair Covers for Christmas Dining Chair' }],
    });

    expect(matches[0].templateId).toBe('');
    expect(matches[0].confidence).toBeLessThan(0.55);
  });

  it('短语别名优先于散词：散词先命中也不能把短语挤出判定', async () => {
    const rows: Row[] = [
      {
        id: 'phrase-first',
        name: 'AI · 圣诞门把手套',
        categoryName: '圣诞门把手套',
        categoryPath: '节日装饰 > 门把手套',
        groupName: 'AI 生成',
        boundCategories: [],
        // 库里先存了散词，后补进短语（复用已有模板时就是这种情况）
        aliases: ['christmas', 'door', 'handle', 'christmas door handle covers'],
      },
    ];
    const { service } = build({ rows });

    const { matches } = await service.match({
      useAi: false,
      items: [{ key: 'pf', title: '2-Pack Christmas Door Handle Covers, Santa Claus Plush' }],
    });

    expect(matches[0]).toMatchObject({ templateId: 'phrase-first', source: 'keyword' });
    expect(matches[0].confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('相同商品重复判定命中缓存，不再重复调模型', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: '{"matches":[{"key":"cached","templateId":"img-trash-bin","confidence":0.9,"reason":"trash bin"}]}',
    });
    const { service } = build({ chat });
    const item = { key: 'cached', title: 'Dual Bin Trash Can' };

    const first = await service.match({ aiConfigId: 7, items: [item] });
    const second = await service.match({ aiConfigId: 7, items: [item] });

    expect(chat).toHaveBeenCalledTimes(1);
    expect(second.matches[0].templateId).toBe(first.matches[0].templateId);
  });

  it('模板库变化后缓存失效，商品会重新判定', async () => {
    const chat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: '{"matches":[{"key":"fresh","templateId":"img-trash-bin","confidence":0.9,"reason":"trash bin"}]}',
    });
    const { service } = build({ chat });
    const item = { key: 'fresh', title: 'Dual Bin Trash Can' };
    await service.match({ aiConfigId: 7, items: [item] });

    // 模拟自动生成模板后模板库变了（aliases 更新同样会进版本号）
    (TEMPLATES[0] as Row).aliases = ['desktop organizer'];
    try {
      await service.match({ aiConfigId: 7, items: [item] });
      expect(chat).toHaveBeenCalledTimes(2);
    } finally {
      delete (TEMPLATES[0] as Row).aliases;
    }
  });

  it('多批并发且一批失败时，其余商品仍拿到判定结果', async () => {
    let call = 0;
    const chat = jest.fn().mockImplementation(async (payload: { messages: Array<{ content: string }> }) => {
      call += 1;
      if (call === 2) return { isSuccess: false, errorMessage: '网关超时' };
      const keys = (JSON.parse(payload.messages[1].content).商品 as Array<{ key: string }>).map((row) => row.key);
      return {
        isSuccess: true,
        answer: JSON.stringify({ matches: keys.map((key) => ({ key, templateId: 'img-trash-bin', confidence: 0.9, reason: 'trash bin' })) }),
      };
    });
    const { service } = build({ chat });
    const items = Array.from({ length: 31 }, (_, index) => ({ key: `x${index}`, title: `Mystery Product ${index}` }));

    const { matches } = await service.match({ aiConfigId: 7, items });

    expect(chat).toHaveBeenCalledTimes(3);
    expect(matches).toHaveLength(31);
    expect(matches.filter((hit) => hit.templateId)).toHaveLength(16);
    expect(matches.some((hit) => hit.reason.includes('模型判定失败'))).toBe(true);
  });

  it('模型失败的结果不进缓存，恢复后同一个商品能重判', async () => {
    const chat = jest.fn()
      .mockResolvedValueOnce({ isSuccess: false, errorMessage: '网关超时' })
      .mockResolvedValueOnce({
        isSuccess: true,
        answer: '{"matches":[{"key":"recover","templateId":"img-trash-bin","confidence":0.9,"reason":"trash bin"}]}',
      });
    const { service } = build({ chat });
    const item = { key: 'recover', title: 'Dual Bin Trash Can' };

    const first = await service.match({ aiConfigId: 7, items: [item] });
    expect(first.matches[0].templateId).toBe('');
    const second = await service.match({ aiConfigId: 7, items: [item] });

    expect(chat).toHaveBeenCalledTimes(2);
    expect(second.matches[0].templateId).toBe('img-trash-bin');
  });

  it('空入参不触发任何 IO', async () => {
    const { service, repo } = build();
    const result = await service.match({ items: [] });
    expect(result).toEqual({ matches: [], usedAi: false });
    expect(repo.find).not.toHaveBeenCalled();
  });
});
