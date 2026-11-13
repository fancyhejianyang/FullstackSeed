import type { PricingRule } from './types';

/** 与“库库上架”一致：公式价默认利润 2、头程 1.2、汇率 3.5、系数 0.6。 */
export const DEFAULT_PRICING: PricingRule = {
  mode: 'formula',
  fixedPrice: 0,
  minPrice: 0,
  maxPrice: 0,
  profit: 2,
  headFee: 1.2,
  exchangeRate: 3.5,
  coefficient: 0.6,
};

export const PRICE_MODE_LABELS: Record<PricingRule['mode'], string> = {
  none: '不设置',
  fixed: '固定价格',
  range: '区间价格',
  formula: '公式价格',
};

function round(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(value, 0) * 100) / 100;
}

/**
 * 最终价 = (采集价 + 利润 + 头程 + 汇率) / 系数。
 * 系数非法（0 或负数）时回落到 0.6，避免除零把价格打成 Infinity。
 */
export function computePrice(collectPrice: number | string | null | undefined, rule: PricingRule): number {
  const base = Number(collectPrice) || 0;
  if (rule.mode === 'none') return round(base);
  if (rule.mode === 'fixed') return round(rule.fixedPrice);
  if (rule.mode === 'range') return round(Math.min(Math.max(base, Number(rule.minPrice) || 0), Number(rule.maxPrice) || base));
  const coefficient = Number(rule.coefficient) > 0 ? Number(rule.coefficient) : 0.6;
  const total = base + (Number(rule.profit) || 0) + (Number(rule.headFee) || 0) + (Number(rule.exchangeRate) || 0);
  return round(total / coefficient);
}

export function priceFormulaText(rule: PricingRule): string {
  const coefficient = Number(rule.coefficient) > 0 ? rule.coefficient : 0.6;
  return `(采集价 ${rule.profit} 利润 ${rule.headFee} 头程 ${rule.exchangeRate} 汇率) ÷ ${coefficient}`;
}
