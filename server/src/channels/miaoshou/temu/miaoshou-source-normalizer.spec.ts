import { MiaoshouSourceNormalizer } from './miaoshou-source-normalizer';
import { TemuSkuNormalizer } from './temu-sku-normalizer';

/**
 * 特征化测试：断言的是「拆分前就已经如此」的行为。
 * 1688 采集数据的字段口径最杂（插件、开放平台、列表摘要各一套），
 * 归一化写错会直接体现在模型的缺项数量上，所以这里固定住关键规则。
 */
function build() {
  return new MiaoshouSourceNormalizer(null as never, new TemuSkuNormalizer());
}

describe('MiaoshouSourceNormalizer', () => {
  describe('extractAttributePairs', () => {
    const normalizer = build();

    it('兼容 {name,value} 与 {attributeName,attributeValue} 两种形状', () => {
      expect(
        normalizer.extractAttributePairs([
          { name: '材质', value: 'PVC' },
          { attributeName: '产地', attributeValue: '广东' },
        ]),
      ).toEqual([
        { name: '材质', value: 'PVC' },
        { name: '产地', value: '广东' },
      ]);
    });

    it('把「键: 值」字符串拆成属性对', () => {
      expect(normalizer.extractAttributePairs(['货号：BL-1001', '风格: 现代'])).toEqual([
        { name: '货号', value: 'BL-1001' },
        { name: '风格', value: '现代' },
      ]);
    });

    it('同名属性只保留第一次出现的值', () => {
      const pairs = normalizer.extractAttributePairs([
        { name: '材质', value: 'PVC' },
        { name: '材质', value: '树脂' },
      ]);
      expect(pairs).toEqual([{ name: '材质', value: 'PVC' }]);
    });

    it('属性表最多保留 40 条，避免把 prompt 撑爆', () => {
      const many = Array.from({ length: 60 }, (_, index) => ({
        name: `属性${index}`,
        value: `值${index}`,
      }));
      expect(normalizer.extractAttributePairs(many)).toHaveLength(40);
    });
  });

  describe('collectSourceText', () => {
    const normalizer = build();

    it('结构化事实排在自由遍历之前', () => {
      const text = normalizer.collectSourceText({
        title: '仿真鳄鱼模型摆件',
        sourceDescription: '材质 PVC，产地广东',
        sourceAttributes: [{ name: '材质', value: 'PVC' }],
        unknownNested: { anything: '杂项文本' },
      });

      expect(text.startsWith('仿真鳄鱼模型摆件')).toBe(true);
      expect(text).toContain('材质PVC');
      expect(text.indexOf('材质PVC')).toBeLessThan(text.indexOf('杂项文本'));
    });
  });

  describe('normalizeSourcingSource', () => {
    const normalizer = build();

    it('公司名当标题时退回页面标题', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '义乌市某某工艺品有限公司',
          raw: { pageTitle: '仿真动物模型摆件 - 阿里巴巴' },
        },
      });
      expect(out.title).toBe('仿真动物模型摆件');
    });

    it('剔除占位图与过小缩略图', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '摆件',
          raw: {
            imageUrls: [
              'https://cbu01.alicdn.com/a.jpg',
              'https://cbu01.alicdn.com/icon.svg',
              'https://cbu01.alicdn.com/tps-15-8.jpg',
            ],
          },
        },
      });
      expect(out.imgUrls).toEqual(['https://cbu01.alicdn.com/a.jpg']);
    });

    it('规格文本去掉价格与库存，并生成每个规格一条 SKU', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '摆件',
          offerId: '730353555575',
          price: { price: 6.8 },
          raw: {
            imageUrls: ['https://cbu01.alicdn.com/a.jpg'],
            skuAttrs: ['BL-1001鳄鱼模型 66g¥6.8库存99994个', 'BL-1032小红狐 15.5g¥2.5库存98097个'],
          },
        },
      });

      expect(out.specOptions).toEqual(['BL-1001鳄鱼模型 66g', 'BL-1032小红狐 15.5g']);
      const skuMap = out.skuMap as Record<string, Record<string, unknown>>;
      expect(Object.keys(skuMap)).toEqual(['0:0', '0:1']);
      expect(skuMap['0:0']).toMatchObject({
        itemNum: '730353555575-1',
        price: '6.8',
        length: '',
        weight: '',
        specText: 'BL-1001鳄鱼模型 66g',
      });
    });

    it('把属性表、详情、规格分组、供应商所在地单独带给模型', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '摆件',
          supplier: { location: '广东省深圳市', companyName: '某某工艺厂' },
          raw: {
            attributes: [{ name: '材质', value: 'PVC' }],
            description: '  材质 PVC，产地广东，净重 66g  '.repeat(3),
            skuGroups: [{ name: '颜色', values: ['红', '蓝'] }],
          },
        },
      });

      expect(out.sourceAttributes).toEqual([{ name: '材质', value: 'PVC' }]);
      expect(String(out.sourceDescription)).toContain('材质 PVC');
      expect(String(out.sourceDescription)).not.toMatch(/\s{2,}/);
      expect(out.sourceSpecGroups).toEqual([{ name: '颜色', values: ['红', '蓝'] }]);
      expect(out.sourceSupplierLocation).toBe('广东省深圳市');
      expect(out.sourceSupplier).toBe('某某工艺厂');
      // 官方属性留给 applyCategoryRules 结果，归一化阶段必须是空数组
      expect(out.attributes).toEqual([]);
      expect(out.saleAttributes).toEqual([]);
    });

    it('没有采集图时给出提示，不静默写入', () => {
      const out = normalizer.normalizeSourcingSource({ productData: { title: '摆件' } });
      expect(out.sourceNote).toBe('采集记录里没有可用商品图，写入前请先补图');
    });
  });
});
