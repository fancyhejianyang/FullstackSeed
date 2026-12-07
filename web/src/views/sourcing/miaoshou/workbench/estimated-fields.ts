/**
 * 「AI 推断」项的分级、解析与回写。
 *
 * `estimatedFields` 里混了两类字段：
 * - `attributes.<属性名>`：Temu 必填枚举，模型从官方取值里择了近值；
 * - `skuMap.<skuKey>.<length|width|height|weight>`：包装度量，按同类商品估的。
 *
 * 两类的影响完全不同：前者（尤其风格/图案/主题）直接影响平台搜索与筛选曝光，
 * 值得人工扫一眼；后者只影响运费估算，进 SKU 页签改更顺手。
 * 解析与回写放这里，预览弹窗和商品处理台共用一套口径。
 */
export type EstimateImpact = 'high' | 'low';

export interface EstimatedEntry {
  /** 原始字段名，用于回写时精确从 estimatedFields 剔除 */
  field: string;
  kind: 'attribute' | 'sku';
  /** 展示名：属性名，或包装度量的中文名 */
  name: string;
  impact: EstimateImpact;
  reason: string;
}

export interface EstimatedUpdate {
  /** 被改的原始字段名 */
  field: string;
  name: string;
  pid: number;
  vid: number;
  value: string;
}

/**
 * 这些属性会影响平台搜索、筛选与类目审核，推断错了会掉曝光，标成「建议核对」。
 * 其余枚举（闭合类型、印花类型…）多是结构性字段，选个近似值一般不影响审核。
 */
const HIGH_IMPACT = new Set([
  '风格',
  '图案',
  '主题',
  '产品推荐用途',
  '封面材质',
  '填充材料',
  '内衬材质',
  '面料类型',
  '面料平方克重',
  '制作工艺',
  '点缀功能',
  '编织类型',
]);

const SKU_FIELD_TEXT: Record<string, string> = {
  length: '包装长',
  width: '包装宽',
  height: '包装高',
  weight: '包装重量',
};

/** 把后端的 estimatedFields 解析成可展示、可编辑的条目，高影响项排在前面。 */
export function describeEstimatedFields(fields: string[]): EstimatedEntry[] {
  const list: EstimatedEntry[] = [];
  for (const field of fields) {
    const sku = /^skuMap\..+\.([A-Za-z]+)$/.exec(field);
    if (sku) {
      list.push({
        field,
        kind: 'sku',
        name: SKU_FIELD_TEXT[sku[1]] ?? sku[1],
        impact: 'low',
        reason: '包装度量按同类商品估值，直接影响运费，可在 SKU 页签调整',
      });
      continue;
    }
    const name = field.replace(/^attributes\./, '');
    const high = HIGH_IMPACT.has(name);
    list.push({
      field,
      kind: 'attribute',
      name,
      impact: high ? 'high' : 'low',
      reason: high ? '影响平台搜索与筛选曝光，建议核对' : '按近似值填写，通常不影响审核',
    });
  }
  return list.sort((a, b) => (a.impact === b.impact ? 0 : a.impact === 'high' ? -1 : 1));
}

/**
 * 人工改过推断值后：写入 attributes（同名覆盖，没有就追加），
 * 并从 estimatedFields 里移除——已经确认过的值不该再标「推断」。
 */
export function applyEstimatedValue(info: Record<string, any>, update: EstimatedUpdate): Record<string, any> {
  const attributes = Array.isArray(info.attributes) ? [...(info.attributes as Record<string, any>[])] : [];
  const index = attributes.findIndex((item) => String(item?.name ?? '') === update.name);
  const next: Record<string, any> = { pid: update.pid, vid: update.vid, name: update.name, value: update.value };
  if (index >= 0) attributes[index] = { ...attributes[index], ...next };
  else attributes.push(next);
  const estimatedFields = (Array.isArray(info.estimatedFields) ? (info.estimatedFields as string[]) : []).filter(
    (field) => field !== update.field,
  );
  return { ...info, attributes, estimatedFields };
}
