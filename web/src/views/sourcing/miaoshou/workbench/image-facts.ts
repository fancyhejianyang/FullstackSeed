/**
 * 采集事实 → 生图 prompt 的事实描述段。
 *
 * 用途：妙手/Temu 生图时，前端原本只把「采集图片 + 模板话术」送给模型，
 * 采集到的真实属性（材料、尺寸、颜色/风格/型号、功能介绍）没进 prompt，
 * 导致模型只能照图猜、丢卖点。这里把这些已确认的事实整理成一段约束，
 * 前置到生图 prompt，让模型"画什么产品"有据可依；风格（暖棕/宝蓝/暖木/
 * 奶油/咖啡五套）仍由后端 buildMaterialPrompt 的 skill 总纲注入，两端分工。
 *
 * 事实来源（AI 转换结果 / 1688 采集库行）：
 * - attributes: Array<{ pid?, vid?, name, value }>（材料/颜色/风格/型号等）
 * - skuMap: Record<string, { length?, width?, height?, ... }>（cm）
 * - title: 采集原标题（用于提炼简短功能介绍）
 * - notes / description: 详情描述原文
 *
 * 只做字符串提取与拼接，无副作用、可独立验证。
 */

/** 视觉相关属性名关键词：命中即作为事实注入；排除电气/包装/价格等噪声 */
const VISUAL_ATTR_KEYS = [
  '材质', '材料', '面料', '木质', '工艺',
  '颜色', '色彩', '风格', '图案', '花色',
  '型号', '款式', '形状', '尺寸规格',
];
/** 明确排除的属性（即使含上述词也不注入生图） */
const EXCLUDE_ATTR_KEYS = ['包装', '重量', '价格', '产地', '电池', '电压', '插头', '供电'];

export interface CollectedFactsInput {
  attributes?: unknown;
  skuMap?: unknown;
  title?: unknown;
  notes?: unknown;
  description?: unknown;
}

function normText(value: unknown, max = 60): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** 从 attributes 提取材料/颜色/风格/型号等视觉事实（去重、限量） */
export function extractVisualAttributes(attributes: unknown): string[] {
  if (!Array.isArray(attributes)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of attributes) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const name = normText(row.name ?? row.attributeName ?? row.attrName ?? row.key, 20);
    const value = normText(row.value ?? row.attributeValue ?? row.attrValue, 60);
    if (!name || !value) continue;
    if (EXCLUDE_ATTR_KEYS.some((k) => name.includes(k))) continue;
    if (!VISUAL_ATTR_KEYS.some((k) => name.includes(k))) continue;
    const pair = `${name}：${value}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    out.push(pair);
    if (out.length >= 8) break;
  }
  return out;
}

/** 从 skuMap 取第一组有效长宽高（cm），返回 "长×宽×高 cm"；无值返回空串 */
export function extractSizeFact(skuMap: unknown): string {
  if (!skuMap || typeof skuMap !== 'object') return '';
  const rows = Object.values(skuMap as Record<string, unknown>);
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const nums = [r.length, r.width, r.height].map((v) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    });
    if (nums.every((n) => n > 0)) {
      const [l, w, h] = nums.map((n) => String(Number(n.toFixed(1))));
      return `尺寸约 ${l} × ${w} × ${h} cm`;
    }
  }
  return '';
}

/** 从标题/详情提炼一句简短功能介绍（去掉营销词，截断） */
export function extractFunctionIntro(input: Pick<CollectedFactsInput, 'title' | 'notes' | 'description'>): string {
  const raw = normText(
    input.title ?? input.description ?? input.notes ?? '',
    80,
  );
  if (!raw) return '';
  // 去掉常见规格/促销噪声词，保留品类与用途主干
  const cleaned = raw
    .replace(/批发|一件代发|厂家|直销|包邮|新款|爆款|热销|跨境|亚马逊|temu|拼多多/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? `用途/品类：${cleaned.slice(0, 60)}` : '';
}

/**
 * 组装采集事实段。返回空串表示没有可用事实（调用方应跳过拼接）。
 * 段落以「【产品事实·须严格保留】」开头，便于与风格总纲区分。
 */
export function buildCollectedFactsPrompt(input: CollectedFactsInput): string {
  const attrs = extractVisualAttributes(input.attributes);
  const size = extractSizeFact(input.skuMap);
  const intro = extractFunctionIntro(input);
  const lines = [intro, ...attrs, size].filter((line) => !!line);
  if (!lines.length) return '';
  return `【产品事实·须严格保留，不得改变】${lines.join('；')}。以上为采集确认的真实信息，产品外观、颜色、结构、配件数量必须与参考图一致，不得重绘或增减。`;
}
