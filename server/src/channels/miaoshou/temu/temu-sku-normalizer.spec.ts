import { TemuSkuNormalizer } from './temu-sku-normalizer';

/**
 * 特征化测试：这些断言描述的是「拆分前就已经如此」的行为，
 * 目的是在把方法搬出主服务时能立刻发现行为漂移，而不是重新设计规则。
 */
describe('TemuSkuNormalizer', () => {
  const normalizer = new TemuSkuNormalizer();

  describe('toMeasure', () => {
    it.each([
      ['12cm', 'cm', '12'],
      ['12', 'cm', '12'],
      ['120mm', 'cm', '12'],
      ['1.2m', 'cm', '120'],
      ['5 英寸', 'cm', '12.7'],
      ['1.2kg', 'g', '1200'],
      ['350克', 'g', '350'],
      ['2斤', 'g', '1000'],
      [800, 'g', '800'],
    ])('把 %s 折成目标单位', (input, target, expected) => {
      expect(normalizer.toMeasure(input, target as 'cm' | 'g')).toBe(expected);
    });

    it('认不出单位时返回空串，不猜', () => {
      expect(normalizer.toMeasure('大概挺大的', 'cm')).toBe('');
      expect(normalizer.toMeasure('', 'g')).toBe('');
      expect(normalizer.toMeasure(null, 'g')).toBe('');
      expect(normalizer.toMeasure(0, 'g')).toBe('');
    });
  });

  describe('normalizeSkuMeasures', () => {
    it('只折算度量字段，其余字段原样保留', () => {
      const out = normalizer.normalizeSkuMeasures({
        '0:1': { price: '9.9', length: '12cm', weight: '1.2kg', specText: '红' },
        '0:2': { price: '9.9', length: '', weight: null },
        plain: 'not-an-object',
      });

      expect(out['0:1']).toEqual({
        price: '9.9',
        length: '12',
        weight: '1200',
        specText: '红',
      });
      expect(out['0:2']).toEqual({ price: '9.9', length: '', weight: null });
      expect(out.plain).toBe('not-an-object');
    });
  });

  describe('cleanSpecText', () => {
    it('剔除规格文本里的价格与库存', () => {
      expect(normalizer.cleanSpecText('BL-1001鳄鱼模型 66g¥6.8库存99994个')).toBe(
        'BL-1001鳄鱼模型 66g',
      );
    });

    it('压缩空白并截断超长文本', () => {
      expect(normalizer.cleanSpecText('  红   色  ')).toBe('红 色');
      expect(normalizer.cleanSpecText('规'.repeat(200))).toHaveLength(80);
    });
  });

  describe('fillPackageDefaults', () => {
    it('只补空字段，并逐条返回兜底路径', () => {
      const skuMap: Record<string, unknown> = {
        '0:1': { length: '', width: undefined, height: '20', weight: null },
        '0:2': { length: '12cm', width: '5', height: '6', weight: '1.2kg' },
      };
      const fields = normalizer.fillPackageDefaults(skuMap, {
        length: 10,
        width: 5,
        height: 8,
        weight: 300,
      });

      expect(fields).toEqual([
        'skuMap.0:1.length',
        'skuMap.0:1.width',
        'skuMap.0:1.weight',
      ]);
      expect(skuMap['0:1']).toMatchObject({ length: '10', width: '5', height: '20', weight: '300' });
      // 已有真实值不被模板覆盖
      expect(skuMap['0:2']).toMatchObject({ length: '12cm', weight: '1.2kg' });
    });

    it('模板未配置时不做任何兜底', () => {
      const skuMap = { '0:1': { length: '' } };
      expect(normalizer.fillPackageDefaults(skuMap, null)).toEqual([]);
      expect(skuMap['0:1']).toEqual({ length: '' });
    });
  });

  describe('stripSkuExtras', () => {
    it('只保留妙手认识的 SKU 字段', () => {
      const out = normalizer.stripSkuExtras({
        '0:1': { price: '9.9', specText: '红色', length: '12', unknownField: 1 },
      });
      expect(out).toEqual({ '0:1': { price: '9.9', length: '12' } });
    });
  });

  describe('ensureSkuContract', () => {
    const saleRules = [{ name: '颜色', parentSpecId: 2001 }];

    it('补齐 SKU 枚举并按规则重排 skuKey', () => {
      const result = normalizer.ensureSkuContract(
        {
          '0:1': { price: '9.9', specText: '红色' },
          '0:2': { price: '9.9' },
        },
        saleRules,
        ['备用名', '蓝色'],
      );

      expect(Object.keys(result.skuMap)).toEqual(['2001:1', '2001:2']);
      expect(result.skuMap['2001:1']).toMatchObject({
        price: '9.9',
        skuClassification: 1,
        numberOfPieces: 1,
        pieceUnitCode: 1,
        numberOfPiecesNew: 1,
        pieceNewUnitCode: 1,
      });
      // specText 只用于取名，不能进 create 载荷
      expect((result.skuMap['2001:1'] as Record<string, unknown>).specText).toBeUndefined();
      expect(result.saleAttributes).toEqual([
        {
          name: '颜色',
          parentSpecId: 2001,
          values: [
            { skuKey: '2001:1', vid: 1, name: '红色' },
            { skuKey: '2001:2', vid: 2, name: '蓝色' },
          ],
        },
      ]);
      expect(result.added).toContain('skuClassification');
    });

    it('旧结果里的非法单件单位会被纠正为「件」', () => {
      const result = normalizer.ensureSkuContract(
        {
          '0:1': {
            price: '9.9',
            skuClassification: 99,
            numberOfPieces: 0,
            pieceUnitCode: 15,
            numberOfPiecesNew: 'x',
            pieceNewUnitCode: 15,
          },
        },
        [],
      );

      expect(result.skuMap['0:1']).toMatchObject({
        skuClassification: 1,
        numberOfPieces: 1,
        pieceUnitCode: 1,
        numberOfPiecesNew: 1,
        pieceNewUnitCode: 1,
      });
      expect(result.added).toContain('pieceUnitCode');
    });

    it('类目没有销售属性时不生成 saleAttributes', () => {
      const result = normalizer.ensureSkuContract({ '0:1': { price: '1' } }, []);
      expect(result.saleAttributes).toEqual([]);
      expect(Object.keys(result.skuMap)).toEqual(['0:1']);
    });

    it('空 SKU 直接返回，不构造契约', () => {
      expect(normalizer.ensureSkuContract({}, saleRules)).toEqual({
        skuMap: {},
        saleAttributes: [],
        added: [],
      });
    });
  });

  describe('ensureParentAttributes', () => {
    const rules = [
      {
        pid: 100,
        name: '是否可用于食品接触',
        values: [{ vid: 67313, name: '是' }],
      },
      {
        pid: 200,
        name: '与食品接触部位材质',
        values: [{ vid: 70001, name: '不锈钢', parentVidList: [67313] }],
      },
    ];

    it('按 parentVidList 反向补父属性', () => {
      const result = normalizer.ensureParentAttributes(
        [{ pid: 200, vid: 70001, name: '与食品接触部位材质', value: '不锈钢' }],
        rules,
      );

      expect(result.attributes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ pid: 100, vid: 67313 }),
          expect.objectContaining({ pid: 200, vid: 70001 }),
        ]),
      );
      expect(result.added).toEqual(['attributes.是否可用于食品接触']);
    });

    it('父属性已经是正确取值时不重复补，也不记兜底', () => {
      const result = normalizer.ensureParentAttributes(
        [
          { pid: 100, vid: 67313 },
          { pid: 200, vid: 70001 },
        ],
        rules,
      );
      expect(result.added).toEqual([]);
      expect(result.attributes).toHaveLength(2);
    });

    it('父属性已有取值、且该取值在依赖列表里时，不被列表第一个覆盖', () => {
      // 面料类型的取值同时允许「超细纤维」「涤纶」，资料写的是涤纶，就不能反推成超细纤维
      const textileRules = [
        {
          pid: 2,
          name: '封面材质',
          values: [
            { vid: 1, name: '超细纤维' },
            { vid: 2, name: '涤纶' },
          ],
        },
        {
          pid: 619,
          name: '面料类型',
          values: [{ vid: 9001, name: '短毛绒', parentVidList: [1, 2] }],
        },
      ];

      const result = normalizer.ensureParentAttributes(
        [
          { pid: 2, vid: 2, name: '封面材质', value: '涤纶' },
          { pid: 619, vid: 9001, name: '面料类型', value: '短毛绒' },
        ],
        textileRules,
      );

      expect(result.added).toEqual([]);
      expect(result.attributes).toEqual(
        expect.arrayContaining([expect.objectContaining({ pid: 2, vid: 2, value: '涤纶' })]),
      );
    });
  });

  describe('toOfficialAttributes', () => {
    const rules = [
      { pid: 100, name: '材质', values: [{ vid: 1, name: 'PVC' }, { vid: 2, name: '金属' }] },
      { pid: 200, name: '产地', values: [{ vid: 3, name: '广东' }] },
    ];

    it('还原成完整规则对象，只带选中的取值', () => {
      const out = normalizer.toOfficialAttributes([{ pid: 100, vid: 2 }], rules);
      expect(out).toEqual([
        { pid: 100, name: '材质', values: [{ vid: 2, name: '金属' }] },
      ]);
    });

    it('未知 pid 或 vid 直接丢弃，不编造', () => {
      expect(
        normalizer.toOfficialAttributes(
          [{ pid: 999, vid: 1 }, { pid: 100, vid: 999 }],
          rules,
        ),
      ).toEqual([]);
    });
  });
});
