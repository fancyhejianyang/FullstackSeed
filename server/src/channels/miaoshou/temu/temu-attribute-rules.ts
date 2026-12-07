/**
 * 类目属性规则：把模型给的 pid/vid 折成妙手能接受的官方属性。
 *
 * 拆自 `MiaoshouTemuFullService.applyCategoryRules`。这一层**只有纯函数**，不碰网络、不碰数据库，
 * 因为属性规则是这类商品最容易出错的地方（条件属性、父属性联动、电气项豁免），
 * 单独拿出来才能用几十条小用例把边界钉住。
 */

export type ProductRule = Record<string, any>;
export type AttributeDefault = { pid: number; vid: number };

export type ChosenAttribute = {
  pid: number;
  vid: number;
  name: string;
  value: string;
};

export type ProductRuleIndex = Map<
  number,
  { rule: ProductRule; values: Map<number, string> }
>;

/** 规则可能裹一层 data（妙手不同接口的包装不一致），这里统一剥掉 */
export function splitCategoryRules(envelope: unknown): {
  productRules: ProductRule[];
  saleRules: ProductRule[];
} {
  const body = (envelope ?? {}) as Record<string, unknown>;
  const rules = (body.data ?? body) as Record<string, unknown>;
  return {
    productRules: (Array.isArray(rules.productAttributeRules)
      ? rules.productAttributeRules
      : []) as ProductRule[],
    saleRules: (Array.isArray(rules.saleAttributeRules)
      ? rules.saleAttributeRules
      : []) as ProductRule[],
  };
}

/**
 * 按 pid 去重类目属性规则。
 *
 * 妙手返回的规则里同一个 pid 会重复出现：抱枕类目的「封面材质 / 填充材料 / 内衬材质」
 * 都是 pid=2，取值表完全相同（涤纶都是 vid 46248），只是展示名不同。
 * 三条同 pid 属性一起塞给模型，它会各挑一个值互相打架——资料明写"100% 涤纶"，
 * 落库却成了"超细纤维"；校验层按 pid 只认一条，另外两条又永远像是没填。
 * 这里只保留第一条，让模型看到的规则和校验口径一致。
 */
export function dedupeRulesByPid(envelope: unknown): unknown {
  const body = (envelope ?? {}) as Record<string, unknown>;
  const rules = (body.data ?? body) as Record<string, unknown>;
  const list = Array.isArray(rules.productAttributeRules)
    ? (rules.productAttributeRules as ProductRule[])
    : [];
  if (!list.length) return envelope;
  const seen = new Set<number>();
  const deduped: ProductRule[] = [];
  for (const rule of list) {
    const pid = Number(rule?.pid);
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    deduped.push(rule);
  }
  const next = { ...rules, productAttributeRules: deduped };
  return body.data ? { ...body, data: next } : next;
}

/**
 * 用货源原文里的材质声明纠正模型的材质属性。
 *
 * 资料写着「封面材质：100% 涤纶」，模型却经常按"豹枕/抱枕一般都柔软"挑成「超细纤维」——
 * 这不是缺项，是**把事实写错**，平台抽检会判虚假描述。材质类取值是有限枚举，
 * 只要原文里出现了某个枚举词，就以原文为准覆盖模型的选择。
 *
 * 只处理材质/材料/成分这类属性，其余属性不动；对不上枚举时保持模型原值。
 */
export function alignMaterialAttribute(
  attributes: Record<string, unknown>[],
  productRules: ProductRule[],
  sourceText: string,
): { attributes: Record<string, unknown>[]; corrected: string | null } {
  if (!sourceText) return { attributes, corrected: null };
  const materialRules = productRules.filter((rule) =>
    /材质|材料|成分/.test(String(rule.name ?? '')),
  );
  if (!materialRules.length) return { attributes, corrected: null };

  // 原文里「XX材质：100% 涤纶」这类声明，取出冒号后那一段，材质词只在段内匹配，
  // 避免把标题里的"棉麻风"误当成面料成分。
  const mentions: string[] = [];
  const pattern =
    /(?:封面材质|内衬材质|填充材料|填充物|面料成分|材质|材料|成分)[：:]\s*([^；;，,\n]{1,40})/g;
  for (const hit of sourceText.matchAll(pattern)) mentions.push(hit[1]);
  if (!mentions.length) return { attributes, corrected: null };

  for (const rule of materialRules) {
    const pid = Number(rule.pid);
    const index = attributes.findIndex((item) => Number(item.pid) === pid);
    if (index < 0) continue;
    const current = String(attributes[index]?.value ?? '');
    const values = (Array.isArray(rule.values) ? rule.values : []) as Record<string, any>[];
    // 枚举词按长度倒序，先匹配"聚酯纤维"再匹配"涤纶"，避免被更短的词抢先
    const candidates = values
      .filter((value) => String(value?.name ?? '') && mentions.some((text) => text.includes(String(value.name))))
      .sort((a, b) => String(b.name).length - String(a.name).length);
    const best = candidates[0];
    if (!best || String(best.name) === current) continue;
    attributes[index] = {
      ...attributes[index],
      vid: Number(best.vid),
      name: String(rule.name ?? attributes[index].name ?? ''),
      value: String(best.name),
    };
    return { attributes, corrected: `${current}→${best.name}` };
  }
  return { attributes, corrected: null };
}

export function buildProductIndex(productRules: ProductRule[]): ProductRuleIndex {
  const index: ProductRuleIndex = new Map();
  for (const rule of productRules) {
    const pid = Number(rule.pid);
    if (!pid) continue;
    const values = new Map<number, string>();
    for (const value of Array.isArray(rule.values) ? rule.values : []) {
      const vid = Number(value?.vid);
      if (vid) values.set(vid, String(value?.name ?? ''));
    }
    index.set(pid, { rule, values });
  }
  return index;
}

/**
 * 规则里 refPid 是模板引用 ID，条件属性用它指向父属性，这里换算成"父属性已选值"。
 */
export function chosenByRef(
  chosen: Array<{ pid: number; vid: number }>,
  productIndex: ProductRuleIndex,
): Map<number, Set<number>> {
  const byRef = new Map<number, Set<number>>();
  for (const item of chosen) {
    const refPid = Number(productIndex.get(item.pid)?.rule?.refPid);
    if (!refPid) continue;
    const set = byRef.get(refPid) ?? new Set<number>();
    set.add(item.vid);
    byRef.set(refPid, set);
  }
  return byRef;
}

/** showCondition 形如 [{ parentRefPid: 1561, parentVids: [61850, 36782] }]，命中任一条件才展示。 */
export function isAttributeVisible(
  rule: ProductRule | undefined,
  visibleRefs: Map<number, Set<number>>,
): boolean {
  const conditions = rule?.showCondition;
  if (!Array.isArray(conditions) || !conditions.length) return true;
  return conditions.some((condition: Record<string, any>) => {
    const parentRef = Number(condition?.parentRefPid);
    const parentVids = (Array.isArray(condition?.parentVids)
      ? condition.parentVids
      : []
    ).map(Number);
    const chosen = visibleRefs.get(parentRef);
    return Boolean(chosen) && parentVids.some((vid: number) => chosen?.has(vid));
  });
}

/**
 * 属性是否适用于当前商品。
 *
 * 妙手把"这个值在什么条件下可选"记在**属性值**的 parentVidList 上：
 * 「木材类型」的所有取值都要求「材料 = 木材」，商品材料是金属时整条属性都不适用，
 * 但模型仍会把它列成缺项，人工永远补不完。
 *
 * 判断口径：只要存在一个取值不依赖父取值（或依赖已被满足），这条属性就适用。
 * 「与食品接触部位材质」里有"不适用/无"这类无条件取值，所以仍会被正确判为必填。
 */
export function isRuleApplicable(
  rule: ProductRule | undefined,
  chosenVids: Set<number>,
): boolean {
  const values = Array.isArray(rule?.values) ? rule.values : [];
  if (!values.length) return true;
  return values.some((value: Record<string, any>) => {
    const parents = Array.isArray(value?.parentVidList)
      ? (value.parentVidList as unknown[]).map(Number)
      : [];
    if (!parents.length) return true;
    return parents.every((vid: number) => chosenVids.has(vid));
  });
}

/**
 * 平台把一批电气属性标成必填，但商品明确"不带电池 / 无需接电"时它们并不适用；
 * 例如雕像摆件的类目规则里也挂着电池容量，不豁免就永远补不完。
 */
export function notApplicableRuleNames(
  attributes: Record<string, unknown>[],
): Set<string> {
  const picked = new Map<string, string>();
  for (const attribute of attributes) {
    const name = String((attribute as Record<string, any>)?.name ?? '');
    const value = String((attribute as Record<string, any>)?.value ?? '');
    if (name) picked.set(name, value);
  }
  const skip = new Set<string>();
  const batteryNames = ['电池类型', '电池数量', '可充电电池', '太阳能电池', '电池容量（mAh）'];
  const electricNames = ['工作电压', '插头规格'];
  if (picked.get('是否带电池') === '否')
    batteryNames.forEach((name) => skip.add(name));
  if (picked.get('供电方式') === '无需接电使用')
    electricNames.forEach((name) => skip.add(name));
  return skip;
}

/**
 * 收集模型输出的官方属性，并按模板默认值补齐。
 *
 * - pid/vid 不在规则内、同 pid 重复的，一律丢弃（妙手会直接拒）；
 * - 条件属性按 showCondition 过滤；
 * - 模板默认值只补「当前可见且合法」的属性，不会把不适用（如不带电池却补电池容量）的塞进去。
 */
export function collectAttributes(
  rawAttributes: Record<string, unknown>[],
  productRules: ProductRule[],
  attributeDefaults: AttributeDefault[] = [],
): { attributes: Record<string, unknown>[]; defaulted: string[] } {
  const attributes: Record<string, unknown>[] = [];
  const defaulted: string[] = [];

  if (!productRules.length) {
    // 类目没有属性规则时无从校验，保留模型原始输出，避免把数据全部丢空。
    attributes.push(...rawAttributes);
    return { attributes, defaulted };
  }

  const productIndex = buildProductIndex(productRules);
  const seenPid = new Set<number>();
  const candidates: ChosenAttribute[] = [];
  for (const attribute of rawAttributes) {
    const pid = Number(attribute?.pid);
    const vid = Number(attribute?.vid);
    const hit = productIndex.get(pid);
    if (!hit || !hit.values.has(vid) || seenPid.has(pid)) continue;
    seenPid.add(pid);
    candidates.push({
      pid,
      vid,
      // 保持原值：规则里 name 偶尔缺失，这里不要擅自改成空串，否则输出结构会和以前不一样
      name: hit.rule.name as string,
      value: hit.values.get(vid) as string,
    });
  }
  // 条件属性（showCondition）依赖父属性的取值，先收集已选值再筛一层。
  const chosenRefs = chosenByRef(candidates, productIndex);
  for (const candidate of candidates) {
    if (!isAttributeVisible(productIndex.get(candidate.pid)?.rule, chosenRefs))
      continue;
    attributes.push(candidate);
  }

  if (!attributeDefaults.length) return { attributes, defaulted };

  const pickedPids = new Set(attributes.map((attribute) => Number(attribute.pid)));
  const visibleRefs = chosenByRef(
    attributes.map((attribute) => ({
      pid: Number(attribute.pid),
      vid: Number(attribute.vid),
    })),
    productIndex,
  );
  for (const item of attributeDefaults) {
    const pid = Number(item?.pid);
    const vid = Number(item?.vid);
    const hit = productIndex.get(pid);
    if (!hit || !hit.values.has(vid) || pickedPids.has(pid)) continue;
    if (!isAttributeVisible(hit.rule, visibleRefs)) continue;
    attributes.push({
      pid,
      vid,
      name: hit.rule.name as string,
      value: hit.values.get(vid) as string,
    });
    pickedPids.add(pid);
    defaulted.push(`attributes.${hit.rule.name}`);
  }

  return { attributes, defaulted };
}

/** 销售属性同理：parentSpecId 不在规则内、没有值的直接丢。 */
export function sanitizeSaleAttributes(
  rawSaleAttributes: Record<string, unknown>[],
  saleRules: ProductRule[],
): Record<string, unknown>[] {
  if (!saleRules.length) return [...rawSaleAttributes];
  const saleIndex = new Map<number, string>();
  for (const rule of saleRules) {
    const specId = Number(rule.parentSpecId);
    if (specId) saleIndex.set(specId, String(rule.name ?? ''));
  }
  const result: Record<string, unknown>[] = [];
  for (const attribute of rawSaleAttributes) {
    const specId = Number(attribute?.parentSpecId);
    const name = saleIndex.get(specId);
    const value = String(attribute?.value ?? '').trim();
    if (!name || !value) continue;
    result.push({ name, value, parentSpecId: specId });
  }
  return result;
}

/**
 * 缺项表的整理：统一命名、剔掉已补/不适用的假缺项、补上规则里真正必填但没给的属性。
 *
 * 顺序有讲究——先按默认值删，再统一命名，最后按可见性筛，否则「材料」和「attributes.材料」
 * 会各留一条，人工永远补不完。
 */
export function reconcileMissingFields(
  missing: Set<string>,
  context: {
    productRules: ProductRule[];
    attributes: Record<string, unknown>[];
    /** 模板里已经用默认值补齐的属性字段 */
    defaultedFields: string[];
  },
): Set<string> {
  const { productRules, attributes, defaultedFields } = context;
  const productIndex = buildProductIndex(productRules);

  // 已经用模板默认值补上的属性，不再算缺项（模型可能只写了"材料"或"attributes.材料"两种形态）。
  for (const field of defaultedFields) {
    missing.delete(field);
    missing.delete(field.replace(/^attributes\./, ''));
  }
  // 统一成 attributes.<name> 一种形态，避免同一属性在缺项里出现两条。
  for (const field of [...missing]) {
    if (field.startsWith('attributes.')) continue;
    if (productRules.some((rule) => String(rule.name) === field)) {
      missing.delete(field);
      missing.add(`attributes.${field}`);
    }
  }

  const chosenRefs = chosenByRef(
    attributes.map((attribute) => ({
      pid: Number(attribute.pid),
      vid: Number(attribute.vid),
    })),
    productIndex,
  );
  const notApplicable = notApplicableRuleNames(attributes);
  // "适用性"要按属性值的 parentVidList 判，不能只看 showCondition（多数类目里它是 null）
  const chosenVids = new Set(attributes.map((attribute) => Number(attribute.vid)));
  // 模型经常把"当前不适用"的条件属性也列成缺项（选了金属材料却报木材类型），
  // 这里按可见性把这类假缺项剔掉，否则人工会被永远补不完的字段卡住。
  for (const field of [...missing]) {
    const name = field.replace(/^attributes\./, '');
    const rule = productRules.find((item) => String(item.name) === name);
    if (!rule) continue;
    if (
      !isAttributeVisible(rule, chosenRefs) ||
      !isRuleApplicable(rule, chosenVids) ||
      notApplicable.has(name)
    ) {
      missing.delete(field);
      missing.delete(`attributes.${name}`);
    }
  }

  for (const rule of productRules) {
    if (!rule.required) continue;
    // 条件属性不满足展示条件时，平台本身就不要求填；
    // 商品明确"不带电池/无需接电"时，相关电池与电气属性同样不适用。
    if (!isAttributeVisible(rule, chosenRefs)) continue;
    if (!isRuleApplicable(rule, chosenVids)) continue;
    if (notApplicable.has(String(rule.name))) continue;
    const pid = Number(rule.pid);
    if (!attributes.some((attribute) => Number(attribute.pid) === pid))
      missing.add(`attributes.${rule.name}`);
  }

  // 模型有时既给了属性值、又把它列进缺项（"材料"是典型），这类假缺项同样要清掉，
  // 否则前台会一直显示"还差 N 项"，逼人工去补一个已经填好的字段。
  const filledNames = new Set(
    attributes
      .filter((attribute) => String(attribute.value ?? '').trim() !== '')
      .map((attribute) => String(attribute.name ?? '')),
  );
  for (const field of [...missing]) {
    if (!field.startsWith('attributes.')) continue;
    if (filledNames.has(field.slice('attributes.'.length))) missing.delete(field);
  }

  return missing;
}
