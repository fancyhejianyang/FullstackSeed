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

    /**
     * 插件改为从 1688 详情页内嵌 JSON 采结构化 SKU 后，skuGroups 的 values 变成了
     * `[{ name, imageUrl }]`。模型要的是名字列表，这里必须拍平，否则规格维度会被整段丢掉。
     */
    it('内嵌 JSON 的对象型规格分组拍平成名字列表', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '手机支架',
          raw: {
            skuGroups: [
              { name: '颜色', values: [{ name: '深空灰', imageUrl: 'https://cbu01.alicdn.com/a.jpg' }, { name: '骑士黑' }] },
              { name: '款式', values: [{ name: '折叠升降' }] },
            ],
          },
        },
      });

      expect(out.sourceSpecGroups).toEqual([
        { name: '颜色', values: ['深空灰', '骑士黑'] },
        { name: '款式', values: ['折叠升降'] },
      ]);
    });

    /** 采到真实三围就写进 skuMap，写入妙手时不再由模型估——「尺寸重量不对」的根因就在这里空着 */
    it('SKU 自带三围时写进 skuMap', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '手机支架',
          offerId: '1017520098347',
          raw: {
            skuInfo: [
              { specAttrs: '深空灰>折叠', price: '6.8', stock: 120, length: 18, width: 12, height: 6, weight: 0.35 },
              { specAttrs: '骑士黑>折叠', price: '7.2', stock: 80, length: 18, width: 12, height: 6, weight: 0.35 },
            ],
          },
        },
      });

      const skuMap = out.skuMap as Record<string, Record<string, unknown>>;
      expect(skuMap['0:0']).toMatchObject({ length: 18, width: 12, height: 6, weight: 0.35 });
      expect(skuMap['0:1']).toMatchObject({ price: '7.2', length: 18 });
    });

    /** 多个 SKU 规格同名时，价格和三围必须各归各位，不能被去重后的索引错配 */
    it('同名规格的 SKU 不合并、三围不错配', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '手机支架',
          offerId: '1017520098347',
          raw: {
            skuInfo: [
              { specAttrs: '均码', price: '6.8', stock: 10, length: 18, width: 12, height: 6, weight: 0.35 },
              { specAttrs: '均码', price: '7.2', stock: 20, length: 25, width: 15, height: 8, weight: 0.6 },
            ],
          },
        },
      });

      const skuMap = out.skuMap as Record<string, Record<string, unknown>>;
      expect(Object.keys(skuMap)).toEqual(['0:0', '0:1']);
      expect(skuMap['0:0']).toMatchObject({ price: '6.8', length: 18, weight: 0.35 });
      expect(skuMap['0:1']).toMatchObject({ price: '7.2', length: 25, weight: 0.6 });
    });

    it('SKU 没带三围时用整包尺寸兜底，0 值不写入', () => {
      const out = normalizer.normalizeSourcingSource({
        productData: {
          title: '手机支架',
          offerId: '1017520098347',
          raw: {
            packageInfo: { length: 20, width: 15, height: 0, weight: 0.4 },
            skuAttrs: ['深空灰'],
          },
        },
      });

      const sku = (out.skuMap as Record<string, Record<string, unknown>>)['0:0'];
      expect(sku).toMatchObject({ length: 20, width: 15, weight: 0.4 });
      // 0cm 是无效尺寸，宁可留空走缺项询问，也不能写进妙手
      expect(sku.height).toBe('');
    });
  });

  /**
   * 妙手采集箱详情的字段名（sourceAttrs / notes / colorMap / packageLength）
   * 和指令点名要的（sourceAttributes / sourceDescription / sourceSpecGroups / length）不一致。
   * 这组断言锁住"折过去"的结果，避免以后字段改名又把事实丢掉、让模型靠图片猜。
   */
  describe('normalizeMiaoshouSource', () => {
    const normalizer = build();

    const detail = {
      commonCollectBoxDetailId: 4151797430,
      title: 'Daisy Cabinet Liner',
      notesText: 'Material：Plastic\r\nItem ID：WU1744144\r\nOrigin：Guangdong, China',
      notes: '<p>Easy to clean</p><img src="https://img.example.com/1.jpg"><p>Non-slip</p>',
      sourceAttrs: [{ name: 'Material', value: 'Plastic' }],
      cateList: ['Home & Kitchen', 'Home Storage & Organization'],
      colorMap: { '1|roll': { name: '1 roll', imgUrls: [] } },
      sizeMap: [],
      colorPropName: 'Quantity',
      skuMap: { ';1|roll;;': { itemNum: null, price: 14.6, packageLength: 30, packageWidth: 12, packageHeight: 3 } },
      imgUrls: ['https://img.example.com/a.jpg'],
    };

    it('属性表折成 sourceAttributes，同名不重复', () => {
      const out = normalizer.normalizeMiaoshouSource(detail) as Record<string, any>;
      const names = out.sourceAttributes.map((item: any) => item.name);
      expect(names).toContain('Material');
      expect(names).toContain('Item ID');
      expect(names).toContain('Origin');
      expect(names.filter((name: string) => name === 'Material')).toHaveLength(1);
    });

    it('详情 HTML 去标签后进 sourceDescription', () => {
      const out = normalizer.normalizeMiaoshouSource(detail) as Record<string, any>;
      expect(out.sourceDescription).toContain('Easy to clean');
      expect(out.sourceDescription).toContain('Non-slip');
      expect(out.sourceDescription).not.toContain('<img');
    });

    it('colorMap 折成规格维度与 specOptions', () => {
      const out = normalizer.normalizeMiaoshouSource(detail) as Record<string, any>;
      expect(out.sourceSpecGroups).toEqual([{ name: 'Quantity', values: ['1 roll'] }]);
      expect(out.specOptions).toEqual(['Quantity:1 roll']);
    });

    it('属性里的 Origin 当作产地依据', () => {
      const out = normalizer.normalizeMiaoshouSource(detail) as Record<string, any>;
      expect(out.sourceSupplierLocation).toBe('Guangdong, China');
    });

    it('包装尺寸补进 SKU 的 length/width/height，已有值不覆盖', () => {
      const out = normalizer.normalizeMiaoshouSource({
        ...detail,
        skuMap: {
          a: { packageLength: 30, packageWidth: 12, packageHeight: 3 },
          b: { length: 99, packageLength: 30 },
        },
      }) as Record<string, any>;
      expect(out.skuMap.a).toMatchObject({ length: 30, width: 12, height: 3 });
      expect(out.skuMap.b.length).toBe(99);
    });

    it('图片、标题、类目原样保留', () => {
      const out = normalizer.normalizeMiaoshouSource(detail) as Record<string, any>;
      expect(out.imgUrls).toEqual(['https://img.example.com/a.jpg']);
      expect(out.title).toBe('Daisy Cabinet Liner');
      expect(out.cateList).toEqual(['Home & Kitchen', 'Home Storage & Organization']);
    });
  });
});
