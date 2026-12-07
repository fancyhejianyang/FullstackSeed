import type { ProductSkuChatContext } from '../product-catalog/product-catalog.service';
import { getAgentBusinessTool } from './agent-business.registry';
import type { AgentPendingAction } from './entities/agent-pending-action.entity';
import type { AgentSkuPendingActionData } from './agent-apps.constants';

/**
 * Agent 会话里给用户看的文案与 SKU 数据清洗：无状态纯函数。
 * 从 agent-workspace.service.ts 抽出。
 */

export function uniqueProductFromContext(
  context: ProductSkuChatContext | null,
) {
  return context && context.matchType !== 'products' ? context.product : null;
}

export function queryMessage(context: ProductSkuChatContext | null) {
  if (!context) return '已执行查询，但没有找到匹配的产品或 SKU。';
  if (context.matchType === 'products') {
    return `找到 ${context.totalProducts} 个可能的产品，请从候选项中确认。`;
  }
  if (context.sku) {
    return `找到 SKU：${context.sku.skuCode}（${context.product.name}）`;
  }
  return `找到产品“${context.product.name}”，请从候选 SKU 中确认。`;
}

export function queryDetailPath(context: ProductSkuChatContext | null) {
  return context && context.matchType !== 'products' && context.sku
    ? '/business-data/product-skus'
    : '/business-data/products';
}

export function pendingActionMessage(pendingAction: AgentPendingAction) {
  const name =
    getAgentBusinessTool(pendingAction.toolKey)?.name ?? '新增 SKU';
  if (
    pendingAction.missingFields.length ||
    pendingAction.validationErrors.length
  ) {
    const missing = pendingAction.missingFields.map((item) =>
      item === 'productId'
        ? '所属产品'
        : item === 'specifications'
          ? '规格参数'
          : item,
    );
    return `已生成${name}待确认操作，尚未保存。请补充：${[
      ...missing,
      ...pendingAction.validationErrors,
    ].join('、')}`;
  }
  return `待确认：${name} — 尚未保存。请核对信息后点击“确认录入”。`;
}

/**
 * 规格参数清洗：限制条数与长度，防原型链污染键，超长对象丢弃而不是报错。
 * 模型生成的数据不可信，这里只保留能安全展示与落库的内容。
 */
export function sanitizeSpecifications(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, unknown> = {};
  Object.entries(value as Record<string, unknown>)
    .slice(0, 50)
    .forEach(([key, item]) => {
      const normalizedKey = key.trim().slice(0, 40);
      if (
        !normalizedKey ||
        ['__proto__', 'prototype', 'constructor'].includes(normalizedKey)
      )
        return;
      if (
        ['string', 'number', 'boolean'].includes(typeof item) ||
        item === null
      ) {
        result[normalizedKey] = item;
        return;
      }
      const serialized = JSON.stringify(item);
      if (serialized && serialized.length <= 2000) {
        result[normalizedKey] = JSON.parse(serialized) as unknown;
      }
    });
  return result;
}

/**
 * SKU 待确认操作数据清洗。productId/productName 由调用方查库核实后传入，
 * 这里只做字段形态规整，不产生额外的数据库访问。
 */
export function sanitizeSkuPendingActionData(
  value: Record<string, unknown>,
  productName: string,
): AgentSkuPendingActionData {
  const productId = Number(value.productId);
  const specifications = sanitizeSpecifications(value.specifications);
  return {
    productId:
      Number.isInteger(productId) && productId > 0 ? productId : null,
    productName,
    skuCode: typeof value.skuCode === 'string' ? value.skuCode.trim() : '',
    name: typeof value.name === 'string' ? value.name.trim() : '',
    specifications,
    isEnabled: value.isEnabled !== false,
  };
}
