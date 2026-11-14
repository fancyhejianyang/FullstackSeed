/**
 * 妙手的缺项键长成 `attributes.材料`、`skuMap.;Black;;.length` 这种，
 * 直接摊给用户看不懂，统一在这里翻成人话。
 */
const SKU_FIELDS: Record<string, string> = { length: '长', width: '宽', height: '高', weight: '重量', netWeight: '净重' };

export function missingLabel(field: string): string {
  if (!field) return '';
  if (field === '__galleryMin5') return '轮播图至少 5 张（当前不足）';
  if (field === 'productOriginProvince') return '产地省份';
  if (field === 'productOriginCountry') return '产地国家';
  if (field === 'outerPackageImgUrls') return '外包装图';
  if (field === 'outerPackageShape' || field === 'outerPackageType') return '外包装形式';
  if (field.startsWith('attributes.')) return `${field.slice('attributes.'.length)}（属性）`;
  const sku = field.match(/^skuMap\.(.+)\.([A-Za-z]+)$/);
  if (sku) {
    const name = SKU_FIELDS[sku[2]];
    const spec = sku[1].replace(/;+/g, ' ').trim();
    if (name) return `SKU ${spec ? `${spec} · ` : ''}${name}${name === '重量' || name === '净重' ? '（克）' : name === '长' || name === '宽' || name === '高' ? '（cm）' : ''}`;
    return `SKU ${spec || sku[2]}`;
  }
  if (field.startsWith('skuMap.')) return `SKU 规格：${field.replace(/^skuMap\./, '').replace(/;+/g, ' ').trim()}`;
  return field;
}

export function phaseLabel(phase: string): string {
  const map: Record<string, string> = {
    idle: '未处理', queued: '排队中', running: '处理中', ready: '可写入', missing: '待补齐', failed: '失败', written: '已写入',
  };
  return map[phase] ?? phase;
}

export type MissingGroupKey = 'attribute' | 'sku' | 'image' | 'base';

export type MissingGroup = {
  key: MissingGroupKey;
  /** 分组标题，例如「属性」「SKU 尺寸重量」 */
  label: string;
  /** 一句说明，讲清这一组要人去哪儿改 */
  hint: string;
  fields: string[];
};

const IMAGE_FIELDS = new Set(['__galleryMin5', 'outerPackageImgUrls']);
const BASE_LABELS: Record<string, string> = {
  productOriginProvince: '产地省份',
  productOriginCountry: '产地国家',
  outerPackageShape: '外包装形式',
  outerPackageType: '外包装形式',
  isBasePlate: '是否带底板',
};

const GROUP_META: Record<MissingGroupKey, { label: string; hint: string }> = {
  attribute: { label: '商品属性', hint: '在下方属性区选择官方取值' },
  sku: { label: 'SKU 维度', hint: '在 SKU 表格里补尺寸/重量' },
  image: { label: '图片', hint: '补足轮播图或指定外包装图' },
  base: { label: '基础信息', hint: '产地、外包装等平台必填项' },
};

/**
 * 缺项按「属性 / SKU / 图片 / 基础信息」分组。
 *
 * 平铺一长串时，运营分不清哪些要去属性区改、哪些要在 SKU 表格里补，
 * 往往盯着 20 个标签无从下手；分组后每组只说自己该去哪儿改。
 */
export function groupMissingFields(fields: string[]): MissingGroup[] {
  const buckets: Record<MissingGroupKey, string[]> = { attribute: [], sku: [], image: [], base: [] };
  for (const field of fields ?? []) {
    if (!field) continue;
    if (IMAGE_FIELDS.has(field)) buckets.image.push(field);
    else if (field.startsWith('skuMap.')) buckets.sku.push(field);
    else if (field.startsWith('attributes.')) buckets.attribute.push(field);
    else buckets.base.push(field);
  }
  return (['attribute', 'sku', 'image', 'base'] as MissingGroupKey[])
    .filter((key) => buckets[key].length)
    .map((key) => ({ key, label: GROUP_META[key].label, hint: GROUP_META[key].hint, fields: buckets[key] }));
}

/** 「属性 5 · SKU 3 · 图片 1」这种一句话概览，用来替代裸数字 */
export function missingSummary(fields: string[]): string {
  return groupMissingFields(fields)
    .map((group) => `${group.label} ${group.fields.length}`)
    .join(' · ');
}

/** 基础信息类缺项的人话名；属性/SKU/图片走缺失标签的通用翻译 */
export function baseFieldLabel(field: string): string {
  return BASE_LABELS[field] ?? missingLabel(field);
}
