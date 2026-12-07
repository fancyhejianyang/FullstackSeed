/**
 * 估算尺寸标记。
 *
 * 货源没给尺寸重量时，AI 会按「同类商品常规包装」估一组数字写进 SKU。
 * 提示词要求这类估值登记到 estimatedFields（界面据此显示「AI 推断」并提示核对），
 * 但模型经常漏登记，结果是一组看起来确定、其实凭空的 18×12×6 / 280g。
 *
 * 这里按事实兜一层：只有「货源 SKU 没有尺寸」且「属性表/详情里也没有带数字的尺寸重量」时，
 * 才把结果里的三围重量补登为估算；有真实依据的一律不动。
 */
const MEASURE_FIELDS = ['length', 'width', 'height', 'weight'] as const;

function hasMeasure(row: Record<string, unknown> | undefined | null): boolean {
  return MEASURE_FIELDS.some((field) => Number(row?.[field]) > 0);
}

export function markEstimatedMeasures(
  info: Record<string, unknown>,
  sourceData: Record<string, unknown>,
): void {
  const skuMap =
    info.skuMap && typeof info.skuMap === 'object' && !Array.isArray(info.skuMap)
      ? (info.skuMap as Record<string, Record<string, unknown>>)
      : null;
  if (!skuMap) return;

  const rows = Object.entries(skuMap).filter(([, row]) => hasMeasure(row));
  if (!rows.length) return;

  const sourceSkus =
    sourceData?.skuMap && typeof sourceData.skuMap === 'object'
      ? Object.values(sourceData.skuMap as Record<string, Record<string, unknown>>)
      : [];
  if (sourceSkus.some((row) => hasMeasure(row))) return;

  // 必须有「数字 + 单位」或「尺寸/重量：数字」才算依据；表头「重量(g)」这种没有数字的不算
  const sourceText = [
    JSON.stringify(sourceData?.sourceAttributes ?? ''),
    String(sourceData?.sourceDescription ?? ''),
  ].join(' ');
  const fromText =
    /\d+(\.\d+)?\s*(cm|mm|kg|g|克|千克|厘米|毫米)/i.test(sourceText) ||
    /(尺寸|长度|宽度|高度|重量|净重|毛重)[^0-9]{0,8}\d/i.test(sourceText);
  if (fromText) return;

  const estimated = new Set(
    Array.isArray(info.estimatedFields) ? (info.estimatedFields as string[]) : [],
  );
  rows.forEach(([key, row]) => {
    MEASURE_FIELDS.forEach((field) => {
      if (Number(row?.[field]) > 0) estimated.add(`skuMap.${key}.${field}`);
    });
  });
  info.estimatedFields = [...estimated];
}
