import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AiTransformDto,
  CreateCollectBoxDto,
  PublishDto,
} from './miaoshou-temu-full.dto';

/** 模拟全局 ValidationPipe：白名单 + 类型转换后校验 */
async function check<T extends object>(cls: new () => T, payload: unknown) {
  const instance = plainToInstance(cls, payload);
  const errors = await validate(instance as object, {
    whitelist: true,
  });
  // 嵌套 DTO 的报错挂在 children 的 children 上，递归收集
  const collect = (list: typeof errors): string[] =>
    list.flatMap((error) => [
      ...Object.values(error.constraints ?? {}),
      ...collect(error.children ?? []),
    ]);
  return { instance: instance as T, messages: collect(errors) };
}

describe('Temu 全托 DTO', () => {
  it('accepts 前端实际发送的完整 AI 转换入参', async () => {
    const { messages } = await check(AiTransformDto, {
      aiConfigId: 2,
      shopId: 14,
      sourceData: { title: '摆件' },
      sourceType: 'ali1688',
      imageUrls: ['https://cbu01.alicdn.com/a.jpg'],
      categoryId: '12140',
      titleRule: '不超过 120 字符',
      titleLength: [56, 85],
      imagePrompt: '白底主图',
      originCountry: 'CN',
      originProvince: '广东',
      selectedPids: [100, 200],
      attributeDefaults: [{ pid: 100, vid: 67313 }],
      defaultPackage: { length: 10, width: 5, height: 8, weight: 300 },
    });
    expect(messages).toEqual([]);
  });

  it('数字字段允许字符串形式（表单/查询串），会转成数字', async () => {
    const { instance, messages } = await check(AiTransformDto, {
      aiConfigId: '2',
      shopId: '14',
      sourceData: {},
      selectedPids: ['100'],
    });
    expect(messages).toEqual([]);
    expect(instance.aiConfigId).toBe(2);
    expect(instance.shopId).toBe(14);
    expect(instance.selectedPids).toEqual([100]);
  });

  it('缺少 aiConfigId 或 sourceData 时给出中文提示', async () => {
    const { messages } = await check(AiTransformDto, {});
    expect(messages).toEqual(
      expect.arrayContaining(['aiConfigId 必须是整数', 'sourceData 必须是对象']),
    );
  });

  it('拒绝未知 sourceType 与超长 titleLength', async () => {
    const { messages } = await check(AiTransformDto, {
      aiConfigId: 2,
      sourceData: {},
      sourceType: 'image',
      titleLength: [1, 2, 3],
    });
    expect(messages).toEqual(
      expect.arrayContaining([
        'sourceType 只能是 miaoshou 或 ali1688',
        'titleLength 需要 [最小, 最大] 两个值',
      ]),
    );
  });

  it('嵌套属性默认值逐项校验', async () => {
    const { messages } = await check(AiTransformDto, {
      aiConfigId: 2,
      sourceData: {},
      attributeDefaults: [{ pid: 0, vid: 'x' }],
    });
    expect(messages).toEqual(
      expect.arrayContaining([
        'attributeDefaults.pid 必须大于 0',
        'attributeDefaults.vid 必须是整数',
      ]),
    );
  });

  it('写采集箱只要求 siteCollectItemInfo 是对象', async () => {
    expect((await check(CreateCollectBoxDto, { siteCollectItemInfo: {} })).messages).toEqual([]);
    const { messages } = await check(CreateCollectBoxDto, {});
    expect(messages).toEqual(['缺少 siteCollectItemInfo']);
  });

  it('发布参数为空数组时直接拒绝，并允许 waitMs 为空', async () => {
    const { messages } = await check(PublishDto, { shopIds: [], detailIds: [] });
    expect(messages).toEqual(
      expect.arrayContaining([
        '至少选择一个发布店铺',
        '至少选择一个待发布商品',
      ]),
    );
    expect(
      (await check(PublishDto, { shopIds: [1], detailIds: [2] })).messages,
    ).toEqual([]);
  });
});
