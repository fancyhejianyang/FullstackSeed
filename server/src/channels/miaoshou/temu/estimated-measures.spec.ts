import { markEstimatedMeasures } from './estimated-measures';

/**
 * 货源没给尺寸时，AI 估的三围必须被标成 estimatedFields，
 * 否则界面上会显示成"采集到的确定数据"（真实故障：折叠支架被估成 18×12×6 / 280g）。
 */
describe('markEstimatedMeasures', () => {
  const buildInfo = () => ({
    skuMap: {
      a: { length: 18, width: 12, height: 6, weight: 280 },
      b: { length: 18, width: 12, height: 6, weight: 280 },
    },
    estimatedFields: [] as string[],
  });

  it('货源完全没有尺寸时，把三围重量补登为估算', () => {
    const info = buildInfo();
    markEstimatedMeasures(info as Record<string, unknown>, {
      skuMap: { a: { length: '', width: '', height: '', weight: '' } },
      sourceAttributes: [{ name: '颜色', value: '重量(g)' }],
      sourceDescription: '材质 金属，风格 通用',
    });
    expect(info.estimatedFields).toEqual([
      'skuMap.a.length',
      'skuMap.a.width',
      'skuMap.a.height',
      'skuMap.a.weight',
      'skuMap.b.length',
      'skuMap.b.width',
      'skuMap.b.height',
      'skuMap.b.weight',
    ]);
  });

  it('货源 SKU 自带尺寸时不标记', () => {
    const info = buildInfo();
    markEstimatedMeasures(info as Record<string, unknown>, {
      skuMap: { a: { length: 18, width: 12, height: 6, weight: 280 } },
    });
    expect(info.estimatedFields).toEqual([]);
  });

  it('属性表/详情里写了带数字的尺寸重量时不标记', () => {
    const info = buildInfo();
    markEstimatedMeasures(info as Record<string, unknown>, {
      sourceAttributes: [{ name: '尺寸', value: '18*12*6cm' }],
      sourceDescription: '单件净重 280g',
    });
    expect(info.estimatedFields).toEqual([]);
  });

  it('保留模型自己登记过的估算项', () => {
    const info = { ...buildInfo(), estimatedFields: ['attributes.风格'] };
    markEstimatedMeasures(info as Record<string, unknown>, {});
    expect(info.estimatedFields).toContain('attributes.风格');
    expect(info.estimatedFields).toContain('skuMap.a.length');
  });

  it('结果里没有尺寸时什么都不做', () => {
    const info = { skuMap: { a: { length: '', width: '', height: '', weight: '' } }, estimatedFields: [] as string[] };
    markEstimatedMeasures(info as Record<string, unknown>, {});
    expect(info.estimatedFields).toEqual([]);
  });
});
