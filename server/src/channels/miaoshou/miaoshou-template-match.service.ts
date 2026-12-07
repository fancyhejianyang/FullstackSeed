import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiFeatureConfigsService } from '../../ai-feature-configs/ai-feature-configs.service';
import { KnowledgeAiProvidersService } from '../../knowledge-ai-providers/knowledge-ai-providers.service';
import { MiaoshouTemuTemplate } from './entities/miaoshou-temu-template.entity';
import { isGenericKeyword, normalizeAliases } from './miaoshou-template-keywords';

/** 送进匹配的商品侧资料：标题必传，类目/属性/备注用来补足语义。 */
export interface TemplateMatchInput {
  key: string;
  title?: string;
  /** 采集来源自带的类目，妙手是英文（Home & Kitchen），1688 是中文 */
  cateList?: string[];
  attrs?: Array<{ name?: string; value?: string }>;
  notes?: string;
}

export interface TemplateMatchResult {
  key: string;
  templateId: string;
  templateName: string;
  /** 0–1，前端展示成百分比 */
  confidence: number;
  reason: string;
  source: 'keyword' | 'ai' | 'none';
  /**
   * 弱命中时的参考模板：只用于界面提示「接近哪一套」。
   * 调用方**不得**拿它当匹配结果去固定类目，否则弱命中会被当成确定结论。
   */
  suggestedTemplateId?: string;
  suggestedTemplateName?: string;
}

/** 规则分低于这个值就交给模型判断；高于它说明关键词已经很明确了。 */
const RULE_CONFIDENCE_MIN = 0.55;
/** 模型自己都没把握的判定不能固定类目，与 prompt 里「低于 0.5 返回空 id」保持一致。 */
const AI_CONFIDENCE_MIN = 0.5;
/** 低于这个分数的弱命中连「建议」都不给：0.1 级别的巧合命中只会误导用户。 */
const SUGGESTION_CONFIDENCE_MIN = 0.3;

/** 一次模型调用最多判定多少个商品，太多会拖长响应也容易漏项。 */
const AI_BATCH_SIZE = 15;
/** 同时发两个批次：比串行省一半时间，又不至于把模型服务商打限流。 */
const AI_BATCH_CONCURRENCY = 2;
const MAX_ITEMS = 200;
/** 判定结果只在内存缓存，模板一改就整体失效；刷新页面仍会重算，但同一次操作里的重复勾选不再花钱。 */
const MATCH_CACHE_TTL = 10 * 60 * 1000;
const MATCH_CACHE_MAX = 500;
/** 单别名单次命中上限：再多就只是同一段文字里重复出现，不该继续加权。 */
const ALIAS_HITS_MAX = 3;

/**
 * 商品 → 模板自动匹配。
 *
 * 两层：先用模板名/类目名的中文关键词做本地判定（零成本、瞬时），
 * 判断不了再把候选模板清单和商品标题一起交给模型，一次调用批量定。
 *
 * 妙手采集箱的商品标题是英文，模板类目是中文，纯关键词对这类商品基本无效，
 * 所以模型兜底不是可选装饰，而是妙手来源的主要路径。
 */
@Injectable()
export class MiaoshouTemplateMatchService {
  private readonly logger = new Logger(MiaoshouTemplateMatchService.name);
  /** 账号欠费/配置失效这类错误短时间不会自愈，记下来避免每批都白跑一次调用 */
  private aiBlockedUntil = 0;
  private readonly matchCache = new Map<string, { at: number; value: TemplateMatchResult }>();

  constructor(
    @InjectRepository(MiaoshouTemuTemplate) private readonly repo: Repository<MiaoshouTemuTemplate>,
    private readonly aiConfigs: AiFeatureConfigsService,
    private readonly aiProviders: KnowledgeAiProvidersService,
  ) {}

  async match(payload: {
    aiConfigId?: number;
    useAi?: boolean;
    items?: TemplateMatchInput[];
  }): Promise<{ matches: TemplateMatchResult[]; usedAi: boolean }> {
    const items = (Array.isArray(payload.items) ? payload.items : [])
      .filter((item) => item && typeof item.key === 'string')
      .slice(0, MAX_ITEMS);
    if (!items.length) return { matches: [], usedAi: false };

    const templates = await this.repo.find({ order: { sortOrder: 'ASC' } });
    if (!templates.length) return { matches: items.map((item) => this.unmatched(item.key, '模板库为空')), usedAi: false };

    const profiles = templates.map((row) => this.profile(row));
    const byTemplateId = new Map(templates.map((row) => [row.id, row]));
    const version = createHash('sha1').update(templates
      .map((row) => `${row.id}:${row.updatedAt?.getTime?.() ?? 0}:${JSON.stringify(row.aliases ?? [])}`)
      .join('|')).digest('hex');
    const useAi = payload.useAi !== false;
    const cacheKey = (item: TemplateMatchInput) => createHash('sha1')
      .update(JSON.stringify([version, payload.aiConfigId ?? 0, useAi, item]))
      .digest('hex');

    const matches: TemplateMatchResult[] = [];
    const pending: TemplateMatchInput[] = [];
    for (const item of items) {
      const cached = this.matchCache.get(cacheKey(item));
      if (cached && Date.now() - cached.at < MATCH_CACHE_TTL) matches.push(cached.value);
      else {
        const hit = this.ruleMatch(profiles, item);
        // 只有过了阈值的命中才带 templateId；弱命中只给建议，必须继续往下判
        if (hit?.templateId) matches.push(hit);
        else pending.push(item);
      }
    }

    let usedAi = false;
    if (pending.length && useAi && payload.aiConfigId && Date.now() >= this.aiBlockedUntil) {
      try {
        const aiMatches = await this.aiMatch(payload.aiConfigId, profiles, pending);
        usedAi = true;
        const got = new Map(aiMatches.map((item) => [item.key, item]));
        for (const item of pending) {
          const hit = got.get(item.key);
          const accepted = hit
            && hit.templateId
            && hit.confidence >= AI_CONFIDENCE_MIN
            && byTemplateId.has(hit.templateId);
          if (accepted) matches.push(hit as TemplateMatchResult);
          else matches.push(this.rejected(item, profiles, hit));
        }
      } catch (error) {
        const message = (error as Error)?.message ?? String(error);
        // 欠费、余额不足、配置未启用这类问题十分钟内不会自己好，先熔断，
        // 否则每次批量处理都要白等一次失败调用。
        if (this.isBlockingAiError(message)) {
          this.aiBlockedUntil = Date.now() + 10 * 60 * 1000;
        }
        this.logger.warn(`模板匹配模型调用失败，退回规则结果：${message}`);
        for (const item of pending) {
          matches.push(this.fallback(profiles, item, '模型判定失败，按关键词结果'));
        }
      }
    } else {
      for (const item of pending) {
        matches.push(this.fallback(profiles, item, useAi ? '没有匹配到模板' : '未启用模型，置信度偏低'));
      }
    }

    const byKey = new Map(items.map((item) => [item.key, item]));
    for (const hit of matches) {
      // 失败态不缓存：网关超时/模型异常过去后，同一个商品必须能重新判定
      if (Date.now() < this.aiBlockedUntil || /模型判定失败|模型调用失败|模型未返回/.test(hit.reason)) continue;
      const source = byKey.get(hit.key);
      if (source) this.matchCache.set(cacheKey(source), { at: Date.now(), value: hit });
    }
    while (this.matchCache.size > MATCH_CACHE_MAX) {
      const oldest = this.matchCache.keys().next().value;
      if (oldest === undefined) break;
      this.matchCache.delete(oldest);
    }

    // 按入参顺序返回，前端直接按下标取用，不必自己再排
    const order = new Map(items.map((item, index) => [item.key, index]));
    matches.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
    return { matches, usedAi };
  }

  /**
   * 模板的关键词画像：类目名是硬线索，模板名与分组名是软线索。
   *
   * 中文没有分词，整词匹配召回很低（标题写「动物模型摆件」，模板叫「雕像摆件」就对不上），
   * 所以每个 ≥3 字的中文词再切一份双字子串，作为弱线索参与打分。
   *
   * 两个细节必须挡住，否则会稳定误判：
   * 1. 「其他（猫梳理美容用具）」这类写法里，括号外是兜底名、括号内才是真品类，
   *    直接整串当核心词会让「其他」这种词命中一切含「其他」的标题；
   * 2. 通用词（通用/配件/用品/收纳…）本身不构成品类依据，核心词和双字子串都要剔除。
   *
   * 另外这里统一转小写：检索文本（goodsText）已经小写，若词表保留大写，
   * 英文模板名（Phone Case / AI）永远匹配不上英文标题。
   */
  private profile(row: MiaoshouTemuTemplate) {
    const cores = new Set<string>();
    const softs = new Set<string>();
    /** 模型生成模板时一并写入的中英同义词：英文标题靠它才能在本地命中，不必每次问模型 */
    // 短语优先：老模板里散词排在前面，若不排序，三个散词就把命中上限占满，
    // 真正有区分度的短语（christmas door handle covers）反而没机会参与。
    const aliases = new Set<string>(normalizeAliases(...(Array.isArray(row.aliases) ? row.aliases : []))
      .sort((a, b) => Number(b.includes(' ')) - Number(a.includes(' ')) || b.length - a.length));
    /** 分组名只按整词计分：它太泛（饰品配件、通用模板），切成双字会把「配件」这类词撒得到处都是 */
    const groupSofts = new Set<string>();
    const addCore = (value?: string) => {
      // 括号外是兜底名、括号内是具体品类，两段分别判断，避免整串被通用词带偏
      for (const part of this.splitBrackets(value)) {
        const text = this.clean(part).toLowerCase();
        if (text.length < 2 || isGenericKeyword(text)) continue;
        cores.add(text);
      }
    };
    const split = (value?: string) => this.clean(value)
      .toLowerCase()
      .split(/[·・,，/、\s\-—>＞]+/)
      .filter((part) => part.length >= 2 && part.length <= 12 && !isGenericKeyword(part));
    const addSoft = (value?: string) => { for (const part of split(value)) softs.add(part); };

    addCore(row.categoryName);
    for (const item of Array.isArray(row.boundCategories) ? row.boundCategories : []) {
      addCore(item?.name);
      // 类目路径里的末段（如「家居装饰 > 收纳盒」）比整条路径更有区分度
      const segments = this.clean(item?.path).split('>').map((part) => part.trim()).filter(Boolean);
      addCore(segments.at(-1));
    }
    addSoft(row.name);
    for (const item of Array.isArray(row.boundCategories) ? row.boundCategories : []) addSoft(item?.name);
    for (const part of split(row.groupName)) {
      softs.add(part);
      groupSofts.add(part);
    }

    // 软词里如果跟类目名重复，就只保留核心身份，避免同一词重复计分
    for (const core of cores) softs.delete(core);
    for (const core of cores) aliases.delete(core);

    const coreGrams = new Set<string>();
    for (const core of cores) {
      for (const gram of this.bigrams(core)) {
        if (cores.has(gram) || isGenericKeyword(gram)) continue;
        coreGrams.add(gram);
      }
    }
    const softGrams = new Set<string>();
    for (const soft of softs) {
      if (groupSofts.has(soft)) continue;
      for (const gram of this.bigrams(soft)) {
        if (cores.has(gram) || coreGrams.has(gram) || softs.has(gram)) continue;
        if (isGenericKeyword(gram)) continue;
        softGrams.add(gram);
      }
    }
    return { id: row.id, name: row.name, categoryName: row.categoryName, categoryPath: row.categoryPath, cores, softs, aliases, coreGrams, softGrams };
  }

  /** 「其他（猫梳理美容用具）」→ ['其他', '猫梳理美容用具']，无括号时返回原串。 */
  private splitBrackets(value?: string): string[] {
    const text = this.clean(value);
    if (!text) return [];
    const matched = text.match(/^([^（(]*)[（(]([^）)]*)[）)]\s*$/);
    if (!matched) return [text];
    const outer = (matched[1] ?? '').trim();
    const inner = (matched[2] ?? '').trim();
    return [outer, inner].filter(Boolean);
  }

  /** 未匹配/弱命中时的统一出口：带上弱命中的建议模板，供界面提示。 */
  private fallback(
    profiles: ReturnType<MiaoshouTemplateMatchService['profile']>[],
    item: TemplateMatchInput,
    note: string,
  ): TemplateMatchResult {
    const hit = this.ruleMatch(profiles, item);
    if (hit) return { ...hit, reason: `${hit.reason}（${note}）` };
    return this.unmatched(item.key, note);
  }

  /** 模型判定不可用（给了空 id / 置信度不够 / id 不在库里）时的结果。 */
  private rejected(
    item: TemplateMatchInput,
    profiles: ReturnType<MiaoshouTemplateMatchService['profile']>[],
    hit?: TemplateMatchResult,
  ): TemplateMatchResult {
    const weak = this.ruleMatch(profiles, item);
    const suggestion = weak?.suggestedTemplateId
      ? { suggestedTemplateId: weak.suggestedTemplateId, suggestedTemplateName: weak.suggestedTemplateName }
      : {};
    const reason = hit?.templateId && hit.confidence < AI_CONFIDENCE_MIN
      ? `模型置信度仅 ${Math.round(hit.confidence * 100)}%，不足 ${Math.round(AI_CONFIDENCE_MIN * 100)}%，按未匹配处理`
      : (hit?.reason || '没有足够接近的模板');
    return {
      key: item.key,
      templateId: '',
      templateName: '',
      confidence: 0,
      reason,
      source: 'none',
      ...suggestion,
    };
  }

  private isBlockingAiError(message: string): boolean {
    return /Arrearage|欠费|Insufficient Balance|余额|未启用|未找到可用|配置/.test(message);
  }

  /** 中文双字子串；英文/数字不切，避免把 model 拆成 od 之类。 */
  private bigrams(text: string): string[] {
    const chars = [...text];
    if (chars.length < 3) return [];
    const out: string[] = [];
    for (let index = 0; index + 1 < chars.length; index += 1) {
      const gram = `${chars[index]}${chars[index + 1]}`;
      if (/^[\u4e00-\u9fa5]{2}$/.test(gram)) out.push(gram);
    }
    return out;
  }

  private ruleMatch(profiles: ReturnType<MiaoshouTemplateMatchService['profile']>[], item: TemplateMatchInput): TemplateMatchResult | null {
    const haystack = this.goodsText(item);
    if (!haystack) return null;
    let best: { profile: (typeof profiles)[number]; score: number; hits: string[] } | null = null;
    let second = 0;

    for (const profile of profiles) {
      let score = 0;
      const hits: string[] = [];
      for (const core of profile.cores) {
        if (!haystack.includes(core)) continue;
        // 类目名命中是最强信号：长约具体，权重按长度平方放大
        score += 40 + core.length * core.length * 4;
        hits.push(core);
      }
      // 双字子串最多取两个，防止长标题里靠碎词把分数堆虚
      let gramHits = 0;
      for (const gram of profile.coreGrams) {
        if (gramHits >= 2 || !haystack.includes(gram)) continue;
        score += 30;
        gramHits += 1;
        hits.push(gram);
      }
      for (const soft of profile.softs) {
        if (!haystack.includes(soft)) continue;
        score += soft.length * soft.length * 2;
        hits.push(soft);
      }
      let softGramHits = 0;
      for (const gram of profile.softGrams) {
        if (softGramHits >= 2 || !haystack.includes(gram)) continue;
        score += 8;
        softGramHits += 1;
        hits.push(gram);
      }
      // 别名是生成模板时由模型给的中英同义词，是英文标题唯一能在本地命中的依据。
      // 权重按长度固定给分（不像核心词那样平方放大），命中一个词只能到"建议"级别，
      // 命中两个以上才够定档——避免 brush、cover 这类单字把商品拽到相邻品类。
      let aliasHits = 0;
      for (const alias of profile.aliases) {
        if (aliasHits >= ALIAS_HITS_MAX || !haystack.includes(alias)) continue;
        // 两词以上的短语才足以定档；单个共享词（christmas / brush / covers）
        // 给再多也只是弱线索，否则会把餐椅套、曲奇模都套到圣诞门把手模板上。
        const phrase = alias.includes(' ');
        score += phrase ? 30 + Math.min(alias.length, 20) : 5 + Math.min(alias.length, 5);
        aliasHits += 1;
        hits.push(alias);
      }
      if (!hits.length) continue;
      if (!best || score > best.score) {
        if (best) second = Math.max(second, best.score);
        best = { profile, score, hits };
      } else {
        second = Math.max(second, score);
      }
    }

    if (!best) return null;
    // 分差越小说明两个模板都像，可信度要打折，免得硬猜
    const margin = (best.score - second) / Math.max(best.score, 1);
    // 56 分（类目名整词命中）算很确定，38 分（类目名双字命中）刚好够用，再低就交给模型
    const base = Math.min(0.9, best.score / 60);
    const confidence = Math.round(Math.min(0.95, base * (0.5 + 0.5 * margin)) * 100) / 100;
    const hits = [...new Set(best.hits)].slice(0, 4).join('、');
    // 没过阈值只给建议，不给 templateId。
    // 之前这里在 0.35 就返回 id，"未启用模型"和"模型失败"两条降级路径会把
    // 0.4~0.5 的弱命中当成确定结论固定类目，前端预匹配还会把它cache下来不再复核。
    if (confidence < RULE_CONFIDENCE_MIN) {
      const usable = confidence >= SUGGESTION_CONFIDENCE_MIN;
      return {
        key: item.key,
        templateId: '',
        templateName: '',
        confidence,
        reason: `只弱命中「${hits}」（${Math.round(confidence * 100)}%），不足以套用模板`,
        source: 'none',
        ...(usable
          ? { suggestedTemplateId: best.profile.id, suggestedTemplateName: best.profile.name }
          : {}),
      };
    }
    return {
      key: item.key,
      templateId: best.profile.id,
      templateName: best.profile.name,
      confidence,
      reason: `标题/属性命中「${hits}」，对应类目 ${best.profile.categoryName || '未命名'}`,
      source: 'keyword',
    };
  }

  /** 模型批量判定：候选模板只给 id/名称/类目，商品只给标题与来源类目，控制 token。 */
  private async aiMatch(
    aiConfigId: number,
    profiles: ReturnType<MiaoshouTemplateMatchService['profile']>[],
    items: TemplateMatchInput[],
  ): Promise<TemplateMatchResult[]> {
    const config = await this.aiConfigs.findUsableContentCreationConfig(aiConfigId);
    const batches: TemplateMatchInput[][] = [];
    for (let start = 0; start < items.length; start += AI_BATCH_SIZE) {
      batches.push(items.slice(start, start + AI_BATCH_SIZE));
    }

    const out: TemplateMatchResult[] = [];
    // 批间并发但限量，避免把模型服务商打限流；每批独立兜底，一批失败不丢别的批。
    for (let start = 0; start < batches.length; start += AI_BATCH_CONCURRENCY) {
      const group = batches.slice(start, start + AI_BATCH_CONCURRENCY);
      const settled = await Promise.all(group.map(async (batch) => {
        try {
          return await this.matchBatch(config, profiles, batch);
        } catch (error) {
          const message = (error as Error)?.message ?? String(error);
          // 批次失败不再往外抛，熔断要在这里设置，否则欠费时会每批都白跑一次
          if (this.isBlockingAiError(message)) this.aiBlockedUntil = Date.now() + 10 * 60 * 1000;
          this.logger.warn(`模板匹配批次失败，该批按未匹配处理：${message}`);
          return batch.map((item) => this.unmatched(item.key, `模型判定失败（批次）：${message}`));
        }
      }));
      for (const results of settled) out.push(...results);
    }
    return out;
  }

  private async matchBatch(
    config: { providerId?: number | null; model?: string | null },
    profiles: ReturnType<MiaoshouTemplateMatchService['profile']>[],
    batch: TemplateMatchInput[],
  ): Promise<TemplateMatchResult[]> {
    const candidates = profiles.map((profile) => ({
      id: profile.id,
      模板: profile.name,
      类目: profile.categoryName || '',
      类目路径: (profile.categoryPath || '').slice(0, 120),
    }));
    const out: TemplateMatchResult[] = [];
    const response = await this.aiProviders.callChat({
      id: config.providerId ?? undefined,
      model: config.model ?? undefined,
      temperature: 0.1,
      question: '请为每个商品选择最合适的模板，只输出 JSON。',
      messages: [
        {
          role: 'system',
          content: [
            '你是 Temu 选品模板匹配助手。给定若干商品和候选模板，为每个商品选出唯一最合适的模板。',
            '判断依据：商品是什么品类、用在什么场景、类目最接近哪个模板的类目路径。',
            '标题可能是英文，模板名可能是中文，按语义判断而不是字面匹配。',
            '只输出 JSON：{"matches":[{"key":"商品key","templateId":"模板id或空字符串","confidence":0.0-1.0,"reason":"一句话依据"}]}。',
            '没有足够接近的模板时 templateId 用空字符串、confidence 低于 0.5，不要硬塞。',
            '只能使用候选模板里的 id，不得编造。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            候选模板: candidates,
            商品: batch.map((item) => ({
              key: item.key,
              标题: this.clean(item.title).slice(0, 160),
              来源类目: (item.cateList ?? []).map((value) => this.clean(value)).filter(Boolean).slice(0, 4),
              关键属性: (item.attrs ?? [])
                .slice(0, 8)
                .map((attr) => `${this.clean(attr?.name)}:${this.clean(attr?.value)}`)
                .filter((text) => text !== ':'),
            })),
          }),
        },
      ],
    });

    if (!response.isSuccess) throw new Error(response.errorMessage || '模型调用失败');
    const parsed = this.extractMatches(response.answer);
    const fallbackName = new Map(profiles.map((profile) => [profile.id, profile.name]));
    for (const row of parsed) {
      const key = String(row?.key ?? '');
      if (!key) continue;
      const templateId = String(row?.templateId ?? '').trim();
      const confidence = Math.max(0, Math.min(1, Number(row?.confidence) || 0));
      const name = fallbackName.get(templateId) ?? '';
      out.push({
        key,
        templateId: name ? templateId : '',
        templateName: name,
        confidence,
        reason: String(row?.reason ?? '').slice(0, 200) || '模型按品类语义判定',
        source: templateId && name ? 'ai' : 'none',
      });
    }
    // 模型漏掉某几个商品时补一条"无匹配"，避免前端拿到 undefined
    for (const item of batch) {
      if (!out.some((hit) => hit.key === item.key)) out.push(this.unmatched(item.key, '模型未返回判定结果'));
    }
    return out;
  }

  /** 模型偶尔包 ``` 或带说明文字，按最宽口径取 matches 数组。 */
  private extractMatches(answer: string): Array<Record<string, unknown>> {
    const text = String(answer ?? '').trim();
    const candidates = [text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')];
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate) as { matches?: unknown };
        if (Array.isArray(parsed?.matches)) return parsed.matches as Array<Record<string, unknown>>;
      } catch {
        /* 继续试下一个候选 */
      }
    }
    return [];
  }

  private goodsText(item: TemplateMatchInput): string {
    return [
      item.title,
      item.notes,
      ...(item.cateList ?? []),
      ...(item.attrs ?? []).map((attr) => `${attr?.name ?? ''} ${attr?.value ?? ''}`),
    ]
      .map((value) => this.clean(value))
      .join(' ')
      .toLowerCase();
  }

  private clean(value: unknown): string {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  private unmatched(key: string, reason: string): TemplateMatchResult {
    return { key, templateId: '', templateName: '', confidence: 0, reason, source: 'none' };
  }
}
