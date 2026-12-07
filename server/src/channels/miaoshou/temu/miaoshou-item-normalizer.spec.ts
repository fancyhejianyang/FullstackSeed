import { MiaoshouItemNormalizer } from './miaoshou-item-normalizer';
import { MiaoshouOriginService, type OriginCountry } from './miaoshou-origin.service';
import { TemuSkuNormalizer } from './temu-sku-normalizer';
import type { MiaoshouClientService } from '../miaoshou-client.service';

const ORIGINS: OriginCountry[] = [
  {
    shortName: 'CN',
    chineseName: '中国',
    province: [{ code: '43000000000006', chineseName: '广东省' }],
  },
];

const EMPTY_RULES = { data: { productAttributeRules: [], saleAttributeRules: [] } };

/** 产地服务本身有单测覆盖，这里只用一个永不返回数据的 client 避免打网络 */
const originClient = {
  post: jest.fn(async () => ({ data: { productOriginCountries: ORIGINS } })),
} as unknown as MiaoshouClientService;

function build() {
  const origins = new MiaoshouOriginService(originClient);
  const skus = new TemuSkuNormalizer();
  return new MiaoshouItemNormalizer(origins, skus);
}

const baseContext = {
  categoryRules: EMPTY_RULES,
  shopTarget: { shopId: 7, site: 'PDDKJ' },
  categoryId: '12140',
  originCountries: ORIGINS,
};

describe('MiaoshouItemNormalizer 平台必填项', () => {
  it('模型没给的外包装/底板字段按最保守默认值补齐并记账', async () => {
    const result = await build().normalize(
      { title: '摆件', imgUrls: ['https://cdn/1.jpg'] },
      baseContext,
    );

    expect(result.cid).toBe('12140');
    expect(result.outerPackageShape).toBe(1);
    expect(result.outerPackageType).toBe(0);
    expect(result.isBasePlate).toBe('0');
    expect(result.goodsLayerDecorationReqs).toEqual([]);
    expect(result.outerPackageImgUrls).toEqual(['https://cdn/1.jpg']);
    expect(result.defaultedFields).toEqual(
      expect.arrayContaining([
        'outerPackageShape',
        'outerPackageType',
        'isBasePlate',
        'goodsLayerDecorationReqs',
        'outerPackageImgUrls',
      ]),
    );
    // 店铺与站点由系统给，不接受模型结果
    expect(result.collectBoxDetailShopList).toEqual([{ shopId: 7, site: 'PDDKJ' }]);
  });

  it('模型已经给了的值不被默认值覆盖', async () => {
    const result = await build().normalize(
      {
        outerPackageShape: 2,
        outerPackageType: 1,
        isBasePlate: '1',
        outerPackageImgUrls: ['https://cdn/pkg.jpg'],
        imgUrls: ['https://cdn/1.jpg'],
      },
      baseContext,
    );
    expect(result.outerPackageShape).toBe(2);
    expect(result.outerPackageType).toBe(1);
    expect(result.isBasePlate).toBe('1');
    // 外包装图必须与主图一致（沿用改造前的强制对齐行为）
    expect(result.outerPackageImgUrls).toEqual(['https://cdn/1.jpg']);
    expect(result.defaultedFields).toContain('outerPackageImgUrls');
    expect(result.defaultedFields).not.toContain('outerPackageShape');
  });

  it('没有图片时把外包装图记成缺项，而不是编造一张', async () => {
    const result = await build().normalize({ title: '摆件' }, baseContext);
    expect(result.outerPackageImgUrls).toBeUndefined();
    expect(result.missingFields).toContain('outerPackageImgUrls');
  });

  it('轮播图不足 5 张时提前记 __galleryMin5，别等写入才失败', async () => {
    const result = await build().normalize(
      {
        imgUrls: ['https://cdn/1.jpg', 'https://cdn/2.jpg', 'https://cdn/3.jpg'],
      },
      baseContext,
    );
    expect(result.missingFields).toContain('__galleryMin5');
  });

  it('5 张及以上不再报轮播图缺项', async () => {
    const result = await build().normalize(
      {
        imgUrls: [1, 2, 3, 4, 5].map((index) => `https://cdn/${index}.jpg`),
      },
      baseContext,
    );
    expect(result.missingFields).not.toContain('__galleryMin5');
  });
});

describe('MiaoshouItemNormalizer 产地', () => {
  it('中文省名折成妙手地区 ID，不再算缺项', async () => {
    const result = await build().normalize(
      { productOriginCountry: '中国', productOriginProvince: '广东省' },
      baseContext,
    );
    expect(result.productOriginCountry).toBe('CN');
    expect(result.productOriginProvince).toBe('43000000000006');
    expect(result.missingFields).not.toContain('productOriginProvince');
  });

  it('中国但缺省份时记缺项（Temu 会直接驳回）', async () => {
    const result = await build().normalize(
      { productOriginCountry: 'China' },
      baseContext,
    );
    expect(result.productOriginCountry).toBe('CN');
    expect(result.missingFields).toContain('productOriginProvince');
  });

  it('模型丢了产地时回落到模板默认产地', async () => {
    const result = await build().normalize(
      {},
      {
        ...baseContext,
        originFallback: { country: '中国大陆', province: '广东' },
      },
    );
    expect(result.productOriginCountry).toBe('CN');
    expect(result.productOriginProvince).toBe('43000000000006');
  });
});

describe('MiaoshouItemNormalizer 属性与 SKU', () => {
  const rules = {
    data: {
      productAttributeRules: [
        {
          pid: 1,
          name: '材料',
          refPid: 11,
          required: true,
          values: [
            { vid: 101, name: '金属' },
            { vid: 102, name: '木材' },
          ],
        },
        {
          pid: 2,
          name: '木材类型',
          refPid: 12,
          required: true,
          showCondition: [{ parentRefPid: 11, parentVids: [102] }],
          values: [{ vid: 201, name: '橡木' }],
        },
      ],
      saleAttributeRules: [{ parentSpecId: 9, name: '颜色' }],
    },
  };

  it('非法销售属性被丢掉，条件属性按父属性筛', async () => {
    const result = await build().normalize(
      {
        attributes: [
          { pid: 1, vid: 101 },
          { pid: 2, vid: 201 },
        ],
        saleAttributes: [
          { parentSpecId: 9, value: '红色' },
          { parentSpecId: 99, value: '未知颜色' },
        ],
      },
      { ...baseContext, categoryRules: rules },
    );
    expect(result.attributes).toEqual([
      { pid: 1, vid: 101, name: '材料', value: '金属' },
    ]);
    expect(result.saleAttributes).toEqual([
      { name: '颜色', value: '红色', parentSpecId: 9 },
    ]);
    // 木材类型不可见，缺项里也不该出现
    expect(result.missingFields).not.toContain('attributes.木材类型');
  });

  it('模板默认包装尺寸重量兜底，已填的不覆盖', async () => {
    const result = await build().normalize(
      {
        skuMap: {
          '0:1': { itemNum: 'A', length: '18', price: 0 },
          '0:2': { itemNum: 'B', price: 0 },
        },
      },
      { ...baseContext, defaultPackage: { length: 20, width: 12, height: 8, weight: 350 } },
    );
    const skuMap = result.skuMap as Record<string, Record<string, unknown>>;
    expect(skuMap['0:1'].length).toBe('18');
    expect(skuMap['0:1'].width).toBe('12');
    expect(skuMap['0:2'].length).toBe('20');
    expect(skuMap['0:2'].weight).toBe('350');
    expect(result.defaultedFields).toEqual(
      expect.arrayContaining(['skuMap.0:2.length', 'skuMap.0:1.width']),
    );
  });

  it('SKU 里已经填好的字段不再留在缺项里', async () => {
    const result = await build().normalize(
      {
        missingFields: ['skuMap.0:1.length', 'skuMap.0:1.weight'],
        skuMap: { '0:1': { itemNum: 'A', length: '18cm', price: 0 } },
      },
      baseContext,
    );
    expect((result.skuMap as Record<string, Record<string, unknown>>)['0:1'].length).toBe('18');
    expect(result.missingFields).not.toContain('skuMap.0:1.length');
    expect(result.missingFields).toContain('skuMap.0:1.weight');
  });

  it('类目没有属性规则时保留模型原始属性', async () => {
    const raw = [{ pid: 1, vid: 101, name: '材料', value: '金属' }];
    const result = await build().normalize({ attributes: raw }, baseContext);
    expect(result.attributes).toEqual(raw);
  });
});

/** 必填枚举属性：模型按"择最贴近值"填了值、并标成估算，这里只做留痕与摘缺项 */
const RULES_WITH_STYLE = {
  data: {
    productAttributeRules: [
      {
        pid: 101,
        name: '风格',
        required: true,
        values: [{ vid: 1011, name: '现代' }],
      },
    ],
    saleAttributeRules: [],
  },
};

describe('MiaoshouItemNormalizer 估算值', () => {
  it('估算出来的属性不再算缺项，并在 estimatedFields 留痕', async () => {
    const result = await build().normalize(
      {
        attributes: [{ pid: 101, vid: 1011, name: '风格', value: '现代' }],
        // 模型把"估算了"的字段同时列进缺项，也要被摘掉
        missingFields: ['attributes.风格'],
        estimatedFields: ['attributes.风格'],
      },
      { ...baseContext, categoryRules: RULES_WITH_STYLE },
    );

    expect(result.missingFields).not.toContain('attributes.风格');
    expect(result.estimatedFields).toEqual(['attributes.风格']);
  });

  it('估算标记但实际没写值的属性，仍然留在缺项里', async () => {
    const result = await build().normalize(
      { estimatedFields: ['attributes.风格'] },
      { ...baseContext, categoryRules: RULES_WITH_STYLE },
    );

    expect(result.estimatedFields).toEqual([]);
    expect(result.missingFields).toContain('attributes.风格');
  });

  it('SKU 尺寸估算落地后不再算缺项并留痕', async () => {
    const result = await build().normalize(
      {
        skuMap: { '0:1': { itemNum: 'A', length: '40', width: '30', height: '12', weight: '500', price: 0 } },
        missingFields: ['skuMap.0:1.length'],
        estimatedFields: ['skuMap.0:1.length', 'skuMap.0:1.weight'],
      },
      baseContext,
    );

    expect(result.missingFields).not.toContain('skuMap.0:1.length');
    expect(result.estimatedFields).toEqual(
      expect.arrayContaining(['skuMap.0:1.length', 'skuMap.0:1.weight']),
    );
  });
});
