/**
 * 模板匹配/生成共用的关键词规则。
 *
 * 放在一处的原因是「哪些词不能当品类依据」这件事必须两边一致：
 * 生成侧写进模板别名的词，匹配侧也要按同样的规则拒收，否则会把噪音
 * 一边存进库、一边又拿它去命中。之前的阈值泄漏就是同一类规则分散在两处导致的。
 */

/** 通用词不能当命中依据：出现在任何商品标题里都不代表品类相同。 */
export const GENERIC_WORDS = new Set([
  '其他', '其它', '通用', '配件', '用品', '工具', '收纳', '家居',
  '商品', '产品', '系列', '套装', '杂项', '未分类', '日用', '用具',
]);

/** 英文别名里的功能词，单独出现说明不了任何品类。 */
const EN_STOPWORDS = new Set([
  'for', 'with', 'and', 'the', 'an', 'of', 'to', 'in', 'on', 'by',
  'set', 'pcs', 'pc', 'pack', 'piece', 'pieces', 'new', 'hot', 'sale',
  'free', 'shipping', 'style', 'item', 'items', 'product', 'products',
]);

/** 别名最短长度：英文 4 字母起（cat/pet 这种太泛），中文 2 字起。 */
const MIN_LATIN_ALIAS = 4;
const MIN_CJK_ALIAS = 2;
export const MAX_ALIASES = 32;

export function isGenericKeyword(text: string): boolean {
  const value = String(text ?? '').trim().toLowerCase();
  if (!value) return true;
  if (GENERIC_WORDS.has(value)) return true;
  if (EN_STOPWORDS.has(value)) return true;
  // 两字母英文（自动模板名里的 AI）没有区分度，还会命中大量英文标题
  if (/^[a-z]{1,2}$/.test(value)) return true;
  return false;
}

/** 别名是否够具体：纯数字、太短、通用词、功能词一律不要。 */
export function isUsableAlias(text: string): boolean {
  const value = String(text ?? '').trim().toLowerCase();
  if (!value || value.length > 40) return false;
  if (/^[\d.\-_/]+$/.test(value)) return false;
  if (isGenericKeyword(value)) return false;
  const latin = value.replace(/[^a-z]/g, '');
  const cjk = value.replace(/[^\u4e00-\u9fa5]/g, '');
  if (!latin && !cjk) return false;
  if (latin && latin.length < MIN_LATIN_ALIAS) return false;
  if (!latin && cjk.length < MIN_CJK_ALIAS) return false;
  return true;
}

/**
   * 把模型给的关键词压成去重后的别名表。
   * 只按逗号/顿号拆：英文短语（door handle cover）必须整体保留，
   * 拆成单词后 christmas / brush / covers 这类共享词会误命中一堆无关商品。
   */
export function normalizeAliases(...inputs: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  for (const input of inputs) {
    for (const part of String(input ?? '').split(/[,，、;；|]+/)) {
      const text = part.trim().toLowerCase();
      if (!isUsableAlias(text)) continue;
      if (out.includes(text)) continue;
      out.push(text);
      if (out.length >= MAX_ALIASES) return out;
    }
  }
  return out;
}

/** 合并别名：保留原有顺序，追加新词，最多 MAX_ALIASES 个。返回 null 表示没有变化。 */
export function mergeAliases(current: unknown, incoming: string[]): string[] | null {
  const base = Array.isArray(current)
    ? current.map((item) => String(item ?? '').trim().toLowerCase()).filter(Boolean)
    : [];
  const next = [...base];
  for (const word of incoming) {
    if (next.includes(word)) continue;
    next.push(word);
    if (next.length >= MAX_ALIASES) break;
  }
  if (next.length === base.length) return null;
  return next;
}


/**
 * 类目定位专用的泛词：这类词在类目树路径里到处都是（「清洁」能撞出 873 个末级类目），
 * 单独拿去匹配只会把商品塞进随便一个含该词的行业类目。
 * 与 GENERIC_WORDS 分开，是因为模板匹配里「收纳」等词还有弱线索价值，定位类目时则必须完全排除。
 */
export const CID_GENERIC_TERMS = new Set([
  '清洁', '清洁刷', '清洗', '洗车', '汽车', '车载', '圣诞', '装饰', '节日',
  '宠物', '用品', '工具', '套装', '配件', '其他', '收纳', '家居', '玩具',
  '儿童', '游戏', '户外', '挂件', '美发', '折叠', '围裙', '替换头',
]);
