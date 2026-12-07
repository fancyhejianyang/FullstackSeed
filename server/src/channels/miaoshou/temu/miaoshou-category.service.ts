import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { KnowledgeAiProvidersService } from '../../../knowledge-ai-providers/knowledge-ai-providers.service';
import { MiaoshouClientService } from '../miaoshou-client.service';
import { MIAOSHOU_FULL } from '../miaoshou-endpoints';

export type CategoryNode = {
  cid: string;
  name: string;
  path: string;
  depth: number;
  parentCid: string | null;
  children: string[];
};

export type CategoryModelConfig = {
  providerId?: number | null;
  model?: string | null;
  temperature?: number | null;
};

/**
 * 妙手类目树：检索、AI 选类目、类目属性规则缓存。
 *
 * 拆自 `MiaoshouTemuFullService`。类目树有 4.5 万个节点、约 5.9 MB，
 * 既不能整棵塞进 prompt，也不能每次转换都重拉，所以这一层的缓存与裁剪逻辑集中在这里。
 */
@Injectable()
export class MiaoshouCategoryService {
  private readonly logger = new Logger(MiaoshouCategoryService.name);
  /** 关键词预筛时送给模型的末级候选上限 */
  private static readonly KEYWORD_CANDIDATE_LIMIT = 150;
  /** 单次下钻候选池里的末级类目上限，超过则继续下钻一层 */
  private static readonly LEAF_POOL_LIMIT = 300;
  /** 类目下钻最多迭代次数，防止死循环 */
  private static readonly CATEGORY_MAX_STEPS = 5;
  /** 类目树缓存有效期 */
  private static readonly CATEGORY_CACHE_TTL = 10 * 60 * 1000;

  private categoryCache: { at: number; nodes: Map<string, CategoryNode> } | null =
    null;
  /** 类目属性规则缓存，写入时用它把 pid/vid 还原成妙手要的完整规则对象。 */
  private ruleCache = new Map<string, { at: number; rules: Record<string, any>[] }>();

  constructor(
    private readonly client: MiaoshouClientService,
    private readonly aiProviders: KnowledgeAiProvidersService,
  ) {}

  /**
   * 类目官方规则。
   *
   * 前端读一次、写入时 loadProductRules 又要读一次，两次落在同一秒就会撞妙手的
   * 「每秒 1 次」限流。这里读到就顺手进缓存，写入链路直接复用同一份。
   */
  async categoryRules(body: Record<string, unknown>) {
    const raw = await this.client.post<Record<string, unknown>>(
      MIAOSHOU_FULL.categoryRules,
      body,
    );
    const cid = String(body?.cid ?? '').trim();
    const payload = ((raw?.data ?? raw) ?? {}) as Record<string, unknown>;
    const rules = Array.isArray(payload?.productAttributeRules)
      ? (payload.productAttributeRules as Record<string, any>[])
      : [];
    if (cid && rules.length) this.ruleCache.set(cid, { at: Date.now(), rules });
    return raw;
  }

  /** 读类目属性规则，命中缓存就不再打接口。 */
  async loadProductRules(cid: string): Promise<Record<string, any>[]> {
    if (!cid) return [];
    const cached = this.ruleCache.get(cid);
    if (
      cached &&
      Date.now() - cached.at < MiaoshouCategoryService.CATEGORY_CACHE_TTL
    ) {
      return cached.rules;
    }
    const raw = await this.categoryRules({ cid: Number(cid) });
    const payload = ((raw as Record<string, unknown>)?.data ?? raw) as Record<
      string,
      unknown
    >;
    const rules = (
      Array.isArray(payload?.productAttributeRules)
        ? payload.productAttributeRules
        : []
    ) as Record<string, any>[];
    this.ruleCache.set(cid, { at: Date.now(), rules });
    return rules;
  }

  /** 妙手类目树有 4.5 万个节点、约 5.9 MB，不能整体塞进 prompt，这里做扁平化 + 裁剪。 */
  private flattenCategoryTree(raw: unknown): Map<string, CategoryNode> {
    const nodes = new Map<string, CategoryNode>();
    const body = (raw ?? {}) as Record<string, unknown>;
    const data = (body.data ?? body) as Record<string, unknown>;
    const tree = (data.cateTree ?? data) as Record<string, unknown>;
    const register = (
      node: unknown,
      parentCid: string | null,
      parentPath: string,
      depth: number,
    ) => {
      if (!node || typeof node !== 'object' || depth > 12) return;
      const raw2 = node as Record<string, unknown>;
      const cid = String(raw2.cid ?? '');
      if (!cid || nodes.has(cid)) return;
      const name = String(raw2.nameChinese ?? raw2.name ?? cid);
      const path = parentPath ? `${parentPath} > ${name}` : name;
      const entry: CategoryNode = {
        cid,
        name,
        path,
        depth,
        parentCid,
        children: [],
      };
      nodes.set(cid, entry);
      if (parentCid && nodes.has(parentCid)) nodes.get(parentCid)!.children.push(cid);
      const kidsRaw = raw2.children;
      if (kidsRaw && typeof kidsRaw === 'object') {
        for (const kid of Object.values(kidsRaw as Record<string, unknown>)) {
          register(kid, cid, path, depth + 1);
        }
      }
    };
    if (tree && typeof tree === 'object') {
      for (const root of Object.values(tree)) register(root, null, '', 1);
    }
    return nodes;
  }

  /** 类目树 5.9 MB，缓存 10 分钟，避免每次转换都整棵重新拉取。 */
  async loadNodes(): Promise<Map<string, CategoryNode>> {
    if (
      this.categoryCache &&
      Date.now() - this.categoryCache.at <
        MiaoshouCategoryService.CATEGORY_CACHE_TTL
    ) {
      return this.categoryCache.nodes;
    }
    // 类目树是 ~4.5 万节点的静态数据，刷新失败时沿用上一版旧缓存，而不是让一次上游抖动
    // 拖垮整条转换（实测妙手 get_category_tree_by_site 偶发 fetch failed → 502，
    // 用户重试等了 8 分钟仍失败）。老版本树最多滞后一个 TTL，对选类目没有实质影响。
    try {
      const raw = await this.client.post<Record<string, unknown>>(
        MIAOSHOU_FULL.categories,
        {},
      );
      const nodes = this.flattenCategoryTree(raw);
      if (!nodes.size) throw new BadRequestException('妙手类目树为空，无法检索类目');
      this.categoryCache = { at: Date.now(), nodes };
      return nodes;
    } catch (error) {
      if (this.categoryCache?.nodes.size) {
        const ageMin = Math.round((Date.now() - this.categoryCache.at) / 60000);
        this.logger.warn(
          `类目树刷新失败，沿用缓存中的旧版本（${this.categoryCache.nodes.size} 节点，已缓存 ${ageMin} 分钟）：`
          + (error instanceof Error ? error.message : String(error)),
        );
        return this.categoryCache.nodes;
      }
      // 没有任何可用缓存（首次加载就失败）时才真正抛错
      throw error;
    }
  }

  /** 类目检索：数字按 cid 精确/前缀匹配，文本按名称与路径包含匹配，末级类目优先。 */
  async searchLeafCategories(keyword: string, limit = 20) {
    const term = String(keyword ?? '').trim();
    if (!term) return { total: 0, list: [] };
    const nodes = await this.loadNodes();
    const numeric = /^\d+$/.test(term);
    const lower = term.toLowerCase();
    const scored: Array<{ node: CategoryNode; score: number }> = [];
    for (const node of nodes.values()) {
      if (node.children.length) continue;
      let score = 0;
      if (numeric) {
        if (node.cid === term) score = 1000;
        else if (node.cid.startsWith(term)) score = 200;
      } else if (node.name.toLowerCase() === lower) {
        score = 300;
      } else if (node.name.toLowerCase().includes(lower)) {
        score = 120;
      } else if (node.path.toLowerCase().includes(lower)) {
        score = 40;
      }
      if (score) scored.push({ node, score: score + Math.min(node.depth, 8) });
    }
    scored.sort((left, right) => right.score - left.score);
    return {
      total: scored.length,
      list: scored
        .slice(0, limit)
        .map(({ node }) => ({ cid: node.cid, name: node.name, path: node.path })),
    };
  }

  private descendantLeafCids(
    nodes: Map<string, CategoryNode>,
    cid: string,
    limit: number,
  ): string[] {
    const leaves: string[] = [];
    const stack = [cid];
    while (stack.length && leaves.length <= limit) {
      const current = stack.pop()!;
      const node = nodes.get(current);
      if (!node) continue;
      if (!node.children.length) {
        leaves.push(current);
        continue;
      }
      stack.push(...node.children);
    }
    return leaves;
  }

  /** 把候选类目按父路径分组序列化，避免重复拼祖先路径。 */
  private describeCategoryPool(
    nodes: Map<string, CategoryNode>,
    cids: string[],
    basePath: string,
  ): Record<string, Array<{ cid: string; name: string }>> {
    const groups: Record<string, Array<{ cid: string; name: string }>> = {};
    const prefix = basePath ? `${basePath} > ` : '';
    for (const cid of cids) {
      const node = nodes.get(cid);
      if (!node) continue;
      const rel =
        prefix && node.path.startsWith(prefix)
          ? node.path.slice(prefix.length)
          : node.path;
      const index = rel.lastIndexOf(' > ');
      const group = index >= 0 ? rel.slice(0, index) : '一级类目';
      const name = index >= 0 ? rel.slice(index + 3) : rel;
      (groups[group] ??= []).push({ cid: node.cid, name });
    }
    return groups;
  }

  private queryGrams(text: string): string[] {
    const grams = new Set<string>();
    for (const segment of text.match(/[\u4e00-\u9fa5]{2,}/g) ?? []) {
      for (let size = 2; size <= Math.min(4, segment.length); size += 1) {
        for (let i = 0; i + size <= segment.length; i += 1) {
          grams.add(segment.slice(i, i + size));
        }
      }
    }
    return [...grams].slice(0, 80);
  }

  /**
   * 用一段中文文本在类目树里定位末级类目（纯本地匹配，不调模型）。
   *
   * 自动建模板时用：模型先把商品标题归纳成中文品类词，再拿这些词来查 cid，
   * 比让模型直接背 cid 稳，也省掉逐条下钻的好几次调用。
   */
  findLeafCidsByText(
    nodes: Map<string, CategoryNode>,
    text: string,
    limit = 8,
  ): string[] {
    return this.keywordLeafCids(nodes, text, limit);
  }

  private keywordLeafCids(
    nodes: Map<string, CategoryNode>,
    text: string,
    limit: number,
  ): string[] {
    const grams = this.queryGrams(text);
    if (!grams.length) return [];
    const hits: Array<{ cid: string; score: number }> = [];
    for (const node of nodes.values()) {
      if (node.children.length) continue;
      let score = 0;
      for (const gram of grams) if (node.path.includes(gram)) score += gram.length * gram.length;
      if (score > 0) hits.push({ cid: node.cid, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit).map((hit) => hit.cid);
  }

  private async askCategoryCid(
    config: CategoryModelConfig,
    candidates: Record<string, Array<{ cid: string; name: string }>>,
    context: { title: string; imageFacts: string; scope: string },
  ): Promise<string> {
    const response = await this.aiProviders.callChat({
      id: config.providerId ?? undefined,
      model: config.model ?? undefined,
      temperature: config.temperature ?? 0.1,
      question: '请从候选类目中选择最合适的类目，只输出 JSON。',
      messages: [
        {
          role: 'system',
          content:
            '你是 Temu 商品类目匹配助手。根据商品标题和图片要点，从候选类目中选出唯一最合适的一个。只输出 JSON：{"cid":"类目ID"}。只能从候选中选择，不得编造；若候选都不合适，输出 {"cid":"0"}。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            商品标题: context.title,
            图片要点: context.imageFacts.slice(0, 1500),
            说明: context.scope,
            候选类目: candidates,
          }),
        },
      ],
    });
    if (!response.isSuccess) {
      throw new BadRequestException(response.errorMessage || 'AI 类目识别失败');
    }
    const cleaned = response.answer
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    let cid = '';
    try {
      cid = String((JSON.parse(cleaned) as Record<string, unknown>).cid ?? '').trim();
    } catch {
      throw new BadRequestException('AI 无法从类目候选中做出选择，请检查采集资料或重试');
    }
    return /^\d+$/.test(cid) ? cid : '';
  }

  /**
   * 类目选择：先按中文关键词预筛末级类目（省一次下钻），命中不足时用层级下钻。
   * 无论哪条路径，发给模型的数据都在几 KB 量级，不再整树下发。
   */
  async selectCategoryCid(
    config: CategoryModelConfig,
    nodes: Map<string, CategoryNode>,
    sourceText: string,
    imageFacts: string,
  ): Promise<string> {
    if (!nodes.size) throw new BadRequestException('妙手类目树为空，无法匹配类目');
    const title = sourceText.slice(0, 400);

    const keywordHits = this.keywordLeafCids(
      nodes,
      sourceText,
      MiaoshouCategoryService.KEYWORD_CANDIDATE_LIMIT,
    );
    if (keywordHits.length >= 8) {
      const cid = await this.askCategoryCid(
        config,
        this.describeCategoryPool(nodes, keywordHits, ''),
        { title, imageFacts, scope: '候选为关键词预筛出的末级类目' },
      );
      if (cid && nodes.has(cid) && !nodes.get(cid)!.children.length) return cid;
    }

    let poolCids = [...nodes.values()]
      .filter((node) => node.depth <= 2)
      .map((node) => node.cid);
    let basePath = '';
    for (
      let step = 0;
      step < MiaoshouCategoryService.CATEGORY_MAX_STEPS && poolCids.length;
      step += 1
    ) {
      const cid = await this.askCategoryCid(
        config,
        this.describeCategoryPool(nodes, poolCids, basePath),
        {
          title,
          imageFacts,
          scope:
            step === 0
              ? '一级到二级类目索引，请选择最接近的分支'
              : '在当前分支下继续细化到末级类目',
        },
      );
      const node = cid ? nodes.get(cid) : undefined;
      if (!node) continue;
      if (!node.children.length) return node.cid;
      const leaves = this.descendantLeafCids(
        nodes,
        node.cid,
        MiaoshouCategoryService.LEAF_POOL_LIMIT,
      );
      if (leaves.length === 1) return leaves[0];
      if (leaves.length > 0 && leaves.length <= MiaoshouCategoryService.LEAF_POOL_LIMIT) {
        poolCids = leaves;
        basePath = node.path;
        continue;
      }
      poolCids = node.children;
      basePath = node.path;
    }
    throw new BadRequestException(
      'AI 未能在妙手类目树中定位末级类目，请补充更具体的商品标题后重试',
    );
  }

  /** item-options 有 499 KB，其中按类目枚举的长列表只保留当前类目相关部分。 */
  trimItemOptions(raw: unknown, cid: string): Record<string, unknown> {
    const body = (raw ?? {}) as Record<string, unknown>;
    const data = (body.data ?? body) as Record<string, unknown>;
    const source = (
      data.data && typeof data.data === 'object' ? data.data : data
    ) as Record<string, unknown>;
    const keepKeys = [
      'outerPackageShapeOptions',
      'outerPackageTypeOptions',
      'suggestedPriceCurrencyTypeAndNameList',
      'skuClassificationList',
      'skuPieceUnitCodeList',
      'individuallyPackedList',
      'pieceNewUnitCodeList',
      'mixTypeList',
      'netContentOptions',
      'enTitleRefTypeList',
      'sizTypeAndSizeTypeNameMap',
      'saleAttributeClothingColorMaxNum',
      'goodsModelTryOnResultMap',
      'packageLimitConfig',
      'descModuleLimitConfig',
    ];
    const trimmed: Record<string, unknown> = {};
    for (const key of keepKeys) if (source[key] !== undefined) trimmed[key] = source[key];
    const toIds = (value: unknown) =>
      Array.isArray(value) ? value.map((item) => String(item)) : [];
    trimmed.requiresNetContent = toIds(source.netContentCidList).includes(cid);
    trimmed.requiresVehicleLibrary = toIds(source.vehicleLibraryRequiredCidList).includes(cid);
    const titleLimits = source.catIdAndProductNameMaxLengthMap as
      | Record<string, unknown>
      | undefined;
    if (titleLimits && titleLimits[cid] !== undefined) {
      trimmed.productNameMaxLength = titleLimits[cid];
    }
    return trimmed;
  }
}
