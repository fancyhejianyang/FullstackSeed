import {
  buildProductIndex,
  chosenByRef,
  collectAttributes,
  isAttributeVisible,
  isRuleApplicable,
  notApplicableRuleNames,
  reconcileMissingFields,
  sanitizeSaleAttributes,
  splitCategoryRules,
  type ProductRule,
} from './temu-attribute-rules';

/** 一棵典型的摆件类目规则：材料决定木材类型是否可见 */
const RULES: ProductRule[] = [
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
  {
    pid: 3,
    name: '是否带电池',
    refPid: 13,
    required: true,
    values: [
      { vid: 301, name: '是' },
      { vid: 302, name: '否' },
    ],
  },
  {
    pid: 4,
    name: '电池容量（mAh）',
    refPid: 14,
    required: true,
    values: [{ vid: 401, name: '1200' }],
  },
  {
    pid: 5,
    name: '木材工艺',
    refPid: 15,
    required: false,
    // 取值依赖父属性 vid：只有选了"木材"才可选
    values: [
      { vid: 501, name: '手工', parentVidList: [102] },
      { vid: 502, name: '批量', parentVidList: [101] },
    ],
  },
];

const metalAttributes = [
  { pid: 1, vid: 101, name: '材料', value: '金属' },
  { pid: 3, vid: 302, name: '是否带电池', value: '否' },
];

describe('splitCategoryRules', () => {
  it('剥掉妙手的 data 包装', () => {
    const { productRules, saleRules } = splitCategoryRules({
      data: {
        productAttributeRules: RULES,
        saleAttributeRules: [{ parentSpecId: 9, name: '颜色' }],
      },
    });
    expect(productRules).toHaveLength(RULES.length);
    expect(saleRules[0].name).toBe('颜色');
  });

  it('没有规则时返回空数组，不抛错', () => {
    expect(splitCategoryRules(null)).toEqual({
      productRules: [],
      saleRules: [],
    });
  });
});

describe('属性可见性与适用性', () => {
  const index = buildProductIndex(RULES);

  it('chosenByRef 把已选值挂到父属性的 refPid 上', () => {
    const refs = chosenByRef([{ pid: 1, vid: 101 }], index);
    expect([...refs.get(11)!]).toEqual([101]);
  });

  it('showCondition 未命中时属性不可见，命中后可见', () => {
    const rule = index.get(2)!.rule;
    expect(isAttributeVisible(rule, new Map())).toBe(false);
    expect(isAttributeVisible(rule, new Map([[11, new Set([101])]]))).toBe(false);
    expect(isAttributeVisible(rule, new Map([[11, new Set([102])]]))).toBe(true);
  });

  it('没有 showCondition 的属性始终可见', () => {
    expect(isAttributeVisible(index.get(1)!.rule, new Map())).toBe(true);
  });

  it('属性取值全部依赖未选中的父值时，整条属性不适用', () => {
    const rule = index.get(5)!.rule;
    expect(isRuleApplicable(rule, new Set([101]))).toBe(true); // 502 命中
    expect(isRuleApplicable(rule, new Set([102]))).toBe(true); // 501 命中
    expect(isRuleApplicable(rule, new Set([999]))).toBe(false);
  });

  it('带"否"这种无条件取值时仍算必填', () => {
    expect(isRuleApplicable(index.get(3)!.rule, new Set())).toBe(true);
  });
});

describe('collectAttributes', () => {
  it('pid/vid 不在规则内、同 pid 重复的都丢掉', () => {
    const { attributes } = collectAttributes(
      [
        { pid: 1, vid: 101 },
        { pid: 1, vid: 102 },
        { pid: 999, vid: 1 },
        { pid: 3, vid: 302 },
      ],
      RULES,
    );
    expect(attributes).toEqual([
      { pid: 1, vid: 101, name: '材料', value: '金属' },
      { pid: 3, vid: 302, name: '是否带电池', value: '否' },
    ]);
  });

  it('材料是金属时，木材类型不进入属性列表', () => {
    const { attributes } = collectAttributes(
      [
        { pid: 1, vid: 101 },
        { pid: 2, vid: 201 },
      ],
      RULES,
    );
    expect(attributes.map((item) => item.pid)).toEqual([1]);
  });

  it('材料选了木材后，木材类型保留', () => {
    const { attributes } = collectAttributes(
      [
        { pid: 1, vid: 102 },
        { pid: 2, vid: 201 },
      ],
      RULES,
    );
    expect(attributes.map((item) => item.pid)).toEqual([1, 2]);
  });

  it('模板默认值只补可见且合法的属性，并逐条记账', () => {
    const { attributes, defaulted } = collectAttributes(
      [{ pid: 1, vid: 101 }],
      RULES,
      [
        { pid: 2, vid: 201 }, // 不可见（材料是金属）
        { pid: 3, vid: 302 }, // 可见，应补
        { pid: 3, vid: 301 }, // 同 pid 重复，跳过
        { pid: 404, vid: 1 }, // 规则里没有
      ],
    );
    expect(attributes.map((item) => item.pid)).toEqual([1, 3]);
    expect(defaulted).toEqual(['attributes.是否带电池']);
  });

  it('类目没有属性规则时原样保留模型输出', () => {
    const raw = [{ pid: 1, vid: 101, name: '材料', value: '金属' }];
    const { attributes } = collectAttributes(raw, []);
    expect(attributes).toEqual(raw);
  });
});

describe('sanitizeSaleAttributes', () => {
  const saleRules = [
    { parentSpecId: 9, name: '颜色' },
    { parentSpecId: 10, name: '尺码' },
  ];

  it('保留规则内的销售属性并统一成 name/value/parentSpecId', () => {
    expect(
      sanitizeSaleAttributes(
        [
          { parentSpecId: 9, name: '颜色', value: ' 红色 ' },
          { parentSpecId: 10, value: 'L' },
          { parentSpecId: 99, value: '未知' },
          { parentSpecId: 9, value: '   ' },
        ],
        saleRules,
      ),
    ).toEqual([
      { name: '颜色', value: '红色', parentSpecId: 9 },
      { name: '尺码', value: 'L', parentSpecId: 10 },
    ]);
  });

  it('没有销售属性规则时原样返回', () => {
    const raw = [{ parentSpecId: 1, value: 'x' }];
    expect(sanitizeSaleAttributes(raw, [])).toEqual(raw);
  });
});

describe('reconcileMissingFields', () => {
  it('把裸属性名统一成 attributes.<name>，不留两条', () => {
    const missing = new Set(['材料']);
    reconcileMissingFields(missing, {
      productRules: RULES,
      attributes: metalAttributes,
      defaultedFields: [],
    });
    // 材料已给，缺项里不该再出现它
    expect([...missing]).toEqual([]);
  });

  it('模型既给属性值又报缺项时，不残留假缺项', () => {
    const missing = new Set(['attributes.材料', 'attributes.是否带电池']);
    reconcileMissingFields(missing, {
      productRules: RULES,
      attributes: metalAttributes,
      defaultedFields: [],
    });
    expect([...missing]).toEqual([]);
  });

  it('模板默认值补上的属性不再算缺项（两种写法都清）', () => {
    const missing = new Set(['材料', 'attributes.材料']);
    reconcileMissingFields(missing, {
      productRules: RULES,
      attributes: [
        { pid: 1, vid: 101, name: '材料', value: '金属' },
        { pid: 3, vid: 302, name: '是否带电池', value: '否' },
      ],
      defaultedFields: ['attributes.材料'],
    });
    expect([...missing]).toEqual([]);
  });

  it('不适用/不可见的假缺项被剔掉，真必填补回来', () => {
    const missing = new Set(['木材类型']);
    reconcileMissingFields(missing, {
      productRules: RULES,
      // 只给了材料，没给电气项：木材类型不可见 → 删；电池两项确实没给 → 补
      attributes: [{ pid: 1, vid: 101, name: '材料', value: '金属' }],
      defaultedFields: [],
    });
    expect([...missing].sort()).toEqual(
      ['attributes.是否带电池', 'attributes.电池容量（mAh）'].sort(),
    );
  });

  it('商品明确"不带电池"时，电池相关必填项豁免', () => {
    const missing = new Set<string>();
    reconcileMissingFields(missing, {
      productRules: RULES,
      attributes: metalAttributes,
      defaultedFields: [],
    });
    expect([...missing]).toEqual([]);
  });

  it('父属性缺失时按规则补进缺项', () => {
    const missing = new Set<string>();
    reconcileMissingFields(missing, {
      productRules: RULES,
      attributes: [],
      defaultedFields: [],
    });
    expect([...missing].sort()).toEqual(
      ['attributes.是否带电池', 'attributes.材料', 'attributes.电池容量（mAh）'].sort(),
    );
  });
});

describe('notApplicableRuleNames', () => {
  it('是否带电池=否 时豁免电池类属性，但不误伤其他属性', () => {
    const skip = notApplicableRuleNames([
      { name: '是否带电池', value: '否' },
      { name: '供电方式', value: '无需接电使用' },
    ]);
    expect(skip.has('电池类型')).toBe(true);
    expect(skip.has('插头规格')).toBe(true);
    expect(skip.has('材料')).toBe(false);
  });

  it('未明确否定时不豁免', () => {
    expect(notApplicableRuleNames([{ name: '是否带电池', value: '是' }]).size).toBe(0);
  });
});
