import type { AgentPendingAction } from './entities/agent-pending-action.entity';
import {
  pendingActionMessage,
  queryDetailPath,
  queryMessage,
  sanitizeSpecifications,
  sanitizeSkuPendingActionData,
  uniqueProductFromContext,
} from './agent-context-messages';
import type { ProductSkuChatContext } from '../product-catalog/product-catalog.service';

describe('agent-context-messages', () => {
  describe('sanitizeSpecifications', () => {
    it('非对象输入返回空对象', () => {
      expect(sanitizeSpecifications(null)).toEqual({});
      expect(sanitizeSpecifications('文本')).toEqual({});
      expect(sanitizeSpecifications([1, 2])).toEqual({});
    });

    it('过滤原型链污染键并截断超长键名', () => {
      const result = sanitizeSpecifications({
        __proto__: 'x',
        constructor: 'x',
        prototype: 'x',
        '  颜色  ': '红',
        [`${'长'.repeat(50)}`]: '值',
      });
      expect(result).toEqual({ 颜色: '红', [`${'长'.repeat(40)}`]: '值' });
      expect(Object.keys(result)).not.toContain('__proto__');
    });

    it('超过 50 条只保留前 50 条，超长嵌套对象被丢弃、长字符串原样保留', () => {
      const many = Object.fromEntries(
        Array.from({ length: 60 }, (_, i) => [`k${i}`, i]),
      );
      expect(Object.keys(sanitizeSpecifications(many))).toHaveLength(50);
      // 2000 字符上限只作用于非基本类型；字符串直接保留
      expect(
        sanitizeSpecifications({ longText: 'x'.repeat(3000) }),
      ).toEqual({ longText: 'x'.repeat(3000) });
      expect(
        sanitizeSpecifications({ nested: { deep: 'x'.repeat(3000) } }),
      ).toEqual({});
    });
  });

  describe('sanitizeSkuPendingActionData', () => {
    it('字段规整：去空白、非法 productId 置空、isEnabled 默认 true', () => {
      const result = sanitizeSkuPendingActionData(
        {
          productId: ' 12 ',
          skuCode: ' SKU-1 ',
          name: ' 红色款 ',
          isEnabled: false,
          specifications: { 颜色: '红' },
        },
        '测试产品',
      );
      expect(result).toEqual({
        productId: 12,
        productName: '测试产品',
        skuCode: 'SKU-1',
        name: '红色款',
        specifications: { 颜色: '红' },
        isEnabled: false,
      });
    });

    it('非法 productId 置 null，isEnabled 缺省为 true', () => {
      const result = sanitizeSkuPendingActionData(
        { productId: 'abc', specifications: null },
        '',
      );
      expect(result.productId).toBeNull();
      expect(result.isEnabled).toBe(true);
      expect(result.specifications).toEqual({});
    });
  });

  describe('queryMessage / queryDetailPath', () => {
    const product = { name: '保温杯', productCode: 'P1', aliases: [] };
    const context = (data: Record<string, unknown>) =>
      data as unknown as ProductSkuChatContext;

    it('多候选/命中 SKU/命中产品三种文案', () => {
      expect(queryMessage(null)).toContain('没有找到');
      expect(
        queryMessage(context({ matchType: 'products', totalProducts: 3 })),
      ).toContain('3 个可能的产品');
      expect(
        queryMessage(
          context({
            matchType: 'sku',
            product,
            sku: { skuCode: 'S-1' },
          }),
        ),
      ).toContain('S-1');
    });

    it('详情跳转路径：命中 SKU 进 SKU 列表，否则进产品列表', () => {
      expect(
        queryDetailPath(
          context({ matchType: 'sku', product, sku: { skuCode: 'S-1' } }),
        ),
      ).toBe('/business-data/product-skus');
      expect(queryDetailPath(null)).toBe('/business-data/products');
    });

    it('uniqueProductFromContext 只在唯一命中时返回产品', () => {
      expect(uniqueProductFromContext(null)).toBeNull();
      expect(
        uniqueProductFromContext(context({ matchType: 'products' })),
      ).toBeNull();
      expect(
        uniqueProductFromContext(context({ matchType: 'product', product })),
      ).toBe(product);
    });
  });

  describe('pendingActionMessage', () => {
    const action = (overrides: Partial<AgentPendingAction>) =>
      ({
        id: 1,
        toolKey: 'productSku.create',
        missingFields: [],
        validationErrors: [],
        ...overrides,
      }) as AgentPendingAction;

    it('完整数据给出确认提示', () => {
      expect(pendingActionMessage(action({}))).toContain('确认录入');
    });

    it('缺项与校验错误合并展示，productId 翻译为「所属产品」', () => {
      const message = pendingActionMessage(
        action({ missingFields: ['productId', 'name'], validationErrors: ['价格必须为正数'] }),
      );
      expect(message).toContain('所属产品');
      expect(message).toContain('价格必须为正数');
    });
  });
});
