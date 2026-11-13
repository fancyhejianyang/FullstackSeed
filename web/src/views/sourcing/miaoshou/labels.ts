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
