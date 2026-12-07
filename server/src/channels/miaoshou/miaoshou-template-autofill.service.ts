import { Injectable, Logger } from '@nestjs/common';
import { ensure1688SuitePrompts, type CarouselPrompt } from './temu/temu-1688-suite-presets';
import { createHash } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiFeatureConfigsService } from '../../ai-feature-configs/ai-feature-configs.service';
import { KnowledgeAiProvidersService } from '../../knowledge-ai-providers/knowledge-ai-providers.service';
import { MiaoshouTemuTemplate } from './entities/miaoshou-temu-template.entity';
import { MiaoshouCategoryService, type CategoryNode } from './temu/miaoshou-category.service';
import { CID_GENERIC_TERMS, mergeAliases, normalizeAliases } from './miaoshou-template-keywords';
import type { TemplateMatchInput } from './miaoshou-template-match.service';

/** 自动生成出来的模板：返回给前端直接当匹配结果用 */
export interface GeneratedTemplate {
  key: string;
  templateId: string;
  templateName: string;
  categoryId: string;
  categoryName: string;
  confidence: number;
  reason: string;
  source: 'ai-generated' | 'reused';
  /** 完整的模板配置：前端立刻拿它去转换，不必等模板列表刷新回来 */
  template: Record<string, unknown>;
}

const DEFAULT_PRICING = {
  mode: 'formula',
  fixedPrice: 0,
  minPrice: 0,
  maxPrice: 0,
  profit: 2,
  headFee: 1.2,
  exchangeRate: 3.5,
  coefficient: 0.6,
};

const DEFAULT_PACKAGE = { length: 0, width: 0, height: 0, weight: 0 };
/** 一次让模型处理多少条商品：太多容易漏项，太少请求轮次多 */
const BATCH_SIZE = 8;
const MAX_ITEMS = 60;

/**
 * 商品 → 自动生成模板。
 *
 * 模板库是人工维护的，覆盖不了源源不断采进来的品类（实测 31 条商品只命中 3 条）。
 * 与其让人手动选一个"最不差"的模板，不如让模型按商品现场造一套：
 * 先归纳中文品类 → 在妙手类目树里定位末级 cid → 生成标题规则/生图提示词/轮播提示词 → 落库。
 *
 * 同一个 cid 只建一个模板，后续同品类商品直接复用，模板库不会无限膨胀。
 */
@Injectable()
export class MiaoshouTemplateAutofillService {
  private readonly logger = new Logger(MiaoshouTemplateAutofillService.name);

  constructor(
    @InjectRepository(MiaoshouTemuTemplate) private readonly repo: Repository<MiaoshouTemuTemplate>,
    private readonly aiConfigs: AiFeatureConfigsService,
    private readonly aiProviders: KnowledgeAiProvidersService,
    private readonly categoryTree: MiaoshouCategoryService,
  ) {}

  async generate(payload: {
    aiConfigId?: number;
    items?: TemplateMatchInput[];
  }): Promise<{ templates: GeneratedTemplate[]; created: number; reused: number }> {
    const items = (Array.isArray(payload.items) ? payload.items : [])
      .filter((item) => item && typeof item.key === 'string' && String(item.title ?? '').trim())
      .slice(0, MAX_ITEMS);
    if (!items.length || !payload.aiConfigId) return { templates: [], created: 0, reused: 0 };

    const config = await this.aiConfigs.findUsableContentCreationConfig(payload.aiConfigId);
    const nodes = await this.categoryTree.loadNodes();
    const existing = await this.repo.find({ order: { sortOrder: 'ASC' } });
    // 三层复用索引，解决"同一品类反复触发生成 → 一堆 auto-* 重复模板"：
    // 1) cid 命中最强（同一末级类目必是同一套模板）；
    // 2) 稳定主键 id（品类归一化的 hash）——类目没定位到时也能认出同一品类，重复生成变成 upsert；
    // 3) 有区分度的别名重叠 ≥2——措辞变了但说的是同一个品类时兜底。
    const byCategory = new Map(existing.filter((row) => row.categoryId).map((row) => [row.categoryId, row]));
    const byId = new Map(existing.map((row) => [row.id, row]));
    // 别名索引只收自动模板：避免新商品凭一次巧合的别名并进人工精修的模板。
    // 与 match 服务共用"有区分度的别名"口径，且要求 ≥2 个重叠，防止两个不同品类被误并。
    const aliasIndex = new Map<string, MiaoshouTemuTemplate[]>();
    for (const row of existing) {
      if (!String(row.id ?? '').startsWith('auto-')) continue;
      for (const alias of this.strongAliases(row.aliases)) {
        const list = aliasIndex.get(alias) ?? [];
        list.push(row);
        aliasIndex.set(alias, list);
      }
    }

    const out: GeneratedTemplate[] = [];
    let created = 0;
    let reused = 0;

    for (let start = 0; start < items.length; start += BATCH_SIZE) {
      const batch = items.slice(start, start + BATCH_SIZE);
      const drafts = await this.askDrafts(config, batch);
      for (const item of batch) {
        const draft = drafts.get(item.key);
        if (!draft) continue;
        // 中文品类词在本地类目树里定位 cid，比让模型背 cid 稳
        const words = [draft.category, ...draft.categoryKeywords.split(/[\s,，、]+/)];
        const cid = this.pickLeafCid(nodes, words, String(item.title ?? ''));
        const node = cid ? nodes.get(cid) : undefined;

        const zhWords = `${draft.category ?? ''} ${draft.categoryKeywords ?? ''}`.split(/[\s/、,，]+/).filter(Boolean);
        const enPhrases = String(draft.keywordsEn ?? '').split(/[,，、;；|]+/).map((phrase) => phrase.trim()).filter(Boolean);
        const aliases = normalizeAliases(draft.category, ...zhWords, ...enPhrases);
        // 稳定主键：有 cid 就用 auto-<cid>，没有就用品类/别名的 hash。
        // 二者都是确定性的——同一品类反复触发生成会命中同一条记录（upsert），不再堆重复模板。
        const id = this.stableId(cid, draft.category, aliases);
        let hit = (cid ? byCategory.get(cid) : undefined) ?? byId.get(id);
        if (!hit && aliases.length) {
          // 标题措辞变了 → id 变了，但两个强别名同时命中同一 auto 模板仍可认定同品类
          const score = new Map<string, number>();
          for (const alias of this.strongAliases(aliases)) {
            for (const row of aliasIndex.get(alias) ?? []) {
              score.set(row.id, (score.get(row.id) ?? 0) + 1);
            }
          }
          let bestId = '';
          let bestScore = 0;
          for (const [candidate, value] of score) {
            if (value > bestScore) { bestScore = value; bestId = candidate; }
          }
          if (bestScore >= 2) hit = byId.get(bestId);
        }
        if (hit) {
          // 复用不是"什么都不做"：这次商品带来的新说法并入别名，模板会越用越准
          const merged = mergeAliases(hit.aliases, aliases);
          if (merged) {
            hit.aliases = merged;
            hit.updatedAt = new Date();
            await this.repo.update({ id: hit.id }, { aliases: merged, updatedAt: hit.updatedAt });
          }
          reused += 1;
          out.push({
            key: item.key,
            templateId: hit.id,
            templateName: hit.name,
            categoryId: hit.categoryId,
            categoryName: hit.categoryName,
            confidence: 0.85,
            reason: `同品类已有模板「${hit.name}」，直接复用`,
            source: 'reused',
            template: this.toDto(hit),
          });
          continue;
        }

        const template = await this.saveTemplate({
          id,
          draft,
          aliases,
          categoryId: cid,
          categoryName: node?.name || draft.category,
          categoryPath: node?.path || draft.category,
          sortOrder: existing.length + created,
        });
        // 同步三层索引：同一批次内后面的同品类商品也要复用这条，而不是再建一次
        if (cid) byCategory.set(cid, template);
        byId.set(template.id, template);
        for (const alias of this.strongAliases(aliases)) {
          const list = aliasIndex.get(alias) ?? [];
          if (!list.some((row) => row.id === template.id)) list.push(template);
          aliasIndex.set(alias, list);
        }
        created += 1;
        out.push({
          key: item.key,
          templateId: template.id,
          templateName: template.name,
          categoryId: template.categoryId,
          categoryName: template.categoryName,
          confidence: cid ? 0.85 : 0.6,
          reason: cid
            ? `按商品生成模板，类目定位到「${template.categoryName}」`
            : `按商品生成模板，但类目树里没定位到末级类目，写入时由 AI 再选`,
          source: 'ai-generated',
          template: this.toDto(template),
        });
      }
    }

    const order = new Map(items.map((item, index) => [item.key, index]));
    out.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
    if (created) this.logger.log(`自动生成模板 ${created} 个，复用 ${reused} 个`);
    return { templates: out, created, reused };
  }

  /**
   * 从品类词里挑一个可信的末级类目。
   *
   * 上一版只要词出现在类目 path 里就算命中，于是：
   * - 「清洁」撞出 873 个末级类目，汽车清洁刷被塞进「焊接喷嘴尖端清洁工具」；
   * - 「圣诞」撞到「圣诞袜、节日装饰袜」，门把手套变节日袜。
   *
   * 现在只认**末级类目名**，且必须满足以下之一：
   * 1. 类目名与品类词完全相等（最强，≥3 字才够分）；
   * 2. 品类词 ≥3 字、被类目名包含且覆盖类目名 60% 以上；
   * 3. 类目名 ≥3 字、被更长的品类词包含（如「门把手」在「圣诞门把手套」里）。
   *
   * 路径匹配彻底移除；泛词直接在词表阶段剔除；分数不够或两名候选接近时留空，
   * 让转换时由服务端 AI 从类目树里选。宁可没有类目，也不要写错类目。
   */
  private pickLeafCid(nodes: Map<string, CategoryNode>, words: string[], title: string): string {
    const terms = [...new Set(
      words
        .flatMap((word) => String(word ?? '').toLowerCase().split(/[\s/、,，]+/))
        .map((word) => word.trim())
        .filter((word) => word.length >= 2 && /[\u4e00-\u9fa5]/.test(word) && !CID_GENERIC_TERMS.has(word)),
    )];
    if (!terms.length) return '';

    const risky = /图书|书籍|绘本|文具|成人|情趣|医疗|药品/;
    const text = `${terms.join(' ')} ${title}`;
    const hits: Array<{ cid: string; score: number; path: string }> = [];

    for (const node of nodes.values()) {
      if (node.children.length) continue;
      let score = 0;
      for (const term of terms) {
        if (node.name === term) score += term.length * 6;
        else if (term.length >= 3 && node.name.includes(term) && term.length / node.name.length >= 0.6) score += term.length * 4;
        else if (node.name.length >= 3 && term.includes(node.name)) score += node.name.length * 5;
      }
      if (score) hits.push({ cid: node.cid, score, path: node.path });
    }

    hits.sort((a, b) => b.score - a.score);
    const best = hits[0];
    // 12 分只够 2 字类目名，太泛；15 分起才可能是具体末级类目
    if (!best || best.score < 15) return '';
    const second = hits[1]?.score ?? 0;
    if (second >= best.score * 0.85) return '';
    const riskyHit = best.path.match(risky);
    if (riskyHit && !text.includes(riskyHit[0])) return '';
    return best.cid;
  }

  /**
   * 自动模板的稳定主键。相同品类必须得到相同 id，重复触发生成时落库变成 upsert。
   * - 定位到 cid：`auto-<cid>`，与历史数据一致；
   * - 没定位到 cid：`auto-k-<hash>`，hash 只取归一化后的品类词与强别名，
   *   不受标题里颜色/数量/促销词波动影响，措辞微调仍落回同一条。
   */
  private stableId(cid: string, category: string, aliases: string[]): string {
    if (cid) return `auto-${cid}`;
    const basis = [category, ...this.strongAliases(aliases)].join('|').toLowerCase().trim();
    const hash = createHash('sha1').update(basis).digest('hex').slice(0, 12);
    return `auto-k-${hash}`;
  }

  /** 有区分度的别名：短语或 ≥3 字中文/≥5 字母英文，与 match 服务的别名口径对齐。 */
  private strongAliases(value: unknown): string[] {
    return Array.isArray(value)
      ? normalizeAliases(...value.filter((item): item is string => typeof item === 'string'))
        .filter((alias) => alias.includes(' ') || alias.replace(/[^a-z]/g, '').length >= 5 || alias.replace(/[^\u4e00-\u9fa5]/g, '').length >= 3)
      : [];
  }

  /** 让模型一次给一批商品写模板草稿：中文品类 + 标题规则 + 生图提示词 + 轮播提示词。 */
  private async askDrafts(
    config: { providerId?: number | null; model?: string | null; temperature?: number | null },
    batch: TemplateMatchInput[],
  ): Promise<Map<string, DraftTemplate>> {
    const response = await this.aiProviders.callChat({
      id: config.providerId ?? undefined,
      model: config.model ?? undefined,
      temperature: 0.3,
      question: '请按商品生成上架模板草稿，只输出 JSON。',
      messages: [
        {
          role: 'system',
          content: [
            '你是 Temu 上架模板设计助手。为每个商品写一套上架模板草稿。',
            '要求：',
            '1. category：中文品类名，2-8 字，用 Temu 类目树里常见的说法，例如「玩具/派对游戏」「厨房工具」。',
            '2. categoryKeywords：3-6 个中文词，空格分隔，用于在类目树里定位末级类目，从大类到具体，例如「玩具 儿童 户外 游戏 投掷」。',
            '3. titleRule：给写 Temu 标题的模型看的要求，40-80 字。写清必须包含的信息（品名、材质、用途、数量、尺寸）与禁止项（不写促销词、不堆砌关键词、不编造未提供的功效）。',
            '4. imagePrompt：给图生图模型看的「Temu 风格生图总要求」，170-240 字。核心原则：图生图而非海报、重点是一眼看懂——产品清楚、卖点直接、手机端快速浏览。必须是结构化的 5 段式，每段用【标签】开头，直接套用下面这段总纲并补上该商品的事实：',
            '   【Temu风格总纲】基于参考产品图生成 Temu 跨境电商商品图，图生图而非海报，画面简洁明亮、背景干净不抢产品，产品主体放大完整露出，重点突出 1 个卖点（从容量/收纳/便携/使用场景里选最贴合该商品的一个），信息区留白便于后期排版，手机端一眼看懂；',
            '   【主体与卖点】产品完整露出、占画面主体不拍小；只讲一个可验证的重点卖点，不堆元素、不做海报式排版；',
            '   【限制词】以输入参考图为唯一事实，严格保持产品形状、颜色、结构、比例、Logo/标签位置与配件数量不变；不得重绘、变形、增减配件，不得生成参考图里没有的文字、品牌、认证标识；只允许改变背景、布光、机位与构图；',
            '   【画面与规格】清除指纹、灰尘与瑕疵，产品干净崭新、边缘清晰锐利；光线柔和均匀，产品与场景光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合不留痕迹；主图 1:1 纯白 RGB(255,255,255) 无缝背景、主体居中占 85%-90%、长边≥1600px，服饰可用 3:4；禁止文字、水印、Logo、边框、价格标签、促销符号、拼贴与模特；',
            '   【材质提示】按主材质补一句布光即可，不要堆专业摄影参数：织物保留纹理与绒面、硬表面控制高光不过曝、玻璃控制反光。',
            '5. carousel：7 条 1688 七槽套图提示词 + 1 条项目尺寸图，按固定顺序给出，每条都带 name 与 prompt，每条 40-80 字。结构统一为「风格｜光线｜空间/氛围｜质感 + 镜头指令」，同一套七张共用同一组风格前缀，只换镜头；每条都锁死商品本体（形状/颜色/结构/配件数量/Logo 位置不变），只允许改背景/机位/光线/构图；画面内不生成文字、水印、价格、认证：',
            '   ① name=白底主图：纯白无缝背景、产品完整居中、边缘清晰，不加道具人物；',
            '   ② name=主图1：正面平视，完整展示商品，实景背景 + 自然光，居中构图；',
            '   ③ name=主图2：侧后 45°，展示背面/侧后细节，三分构图；',
            '   ④ name=细节1：微距特写核心部位与材质纹理，背景虚化；',
            '   ⑤ name=细节2：微距特写第二部位/结构做工，局部裁切放大；',
            '   ⑥ name=场景1：真实使用场景，模特/搭配 + 道具，生活氛围；',
            '   ⑦ name=场景2：第二使用场景，侧光静谧；',
            '   ⑧ name=尺寸图：纯白净底，产品正面完整居中占 60%-65%，四周留白供程序叠加 cm/in，不生成任何数字/刻度/箭头/文字。',
            '6. keywordsEn：3-5 个英文**短语**，英文逗号分隔，每个短语 2-4 个单词，写买家会用来搜索这个品类的完整说法（含同义词），例如「trash can, waste bin, garbage can, kitchen bin」。必须是短语而不是散词：单独的 christmas、brush、covers 会误命中大量无关商品。不要写颜色、尺码、促销词。',
            '只输出 JSON：{"templates":[{"key":"商品key","category":"...","categoryKeywords":"...","keywordsEn":"...","titleRule":"...","imagePrompt":"...","carousel":[{"name":"白底主图","prompt":"..."},{"name":"主图1","prompt":"..."},{"name":"主图2","prompt":"..."},{"name":"细节1","prompt":"..."},{"name":"细节2","prompt":"..."},{"name":"场景1","prompt":"..."},{"name":"场景2","prompt":"..."},{"name":"尺寸图","prompt":"..."}]}]}',
            '不要编造商品没有的材质、配件或功能；信息不足时按标题能给的事实写。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            商品: batch.map((item) => ({
              key: item.key,
              标题: String(item.title ?? '').slice(0, 200),
              来源类目: (item.cateList ?? []).slice(0, 4),
              属性: (item.attrs ?? []).slice(0, 6).map((attr) => `${attr?.name ?? ''}:${attr?.value ?? ''}`),
            })),
          }),
        },
      ],
    });
    if (!response.isSuccess) throw new Error(response.errorMessage || '模板生成模型调用失败');

    const drafts = new Map<string, DraftTemplate>();
    for (const row of this.extractDrafts(response.answer)) {
      const key = String(row?.key ?? '');
      if (!key) continue;
      // 模型有时给对象（带 name），有时只给字符串；两种都收，再补齐到 6 张一套
      const rawCarousel = (Array.isArray(row?.carousel) ? row.carousel : [])
        .map((value) => {
          if (value && typeof value === 'object') {
            const item = value as Record<string, unknown>;
            return { ratio: '1:1', name: String(item.name ?? '').trim() || undefined, prompt: String(item.prompt ?? '').trim() };
          }
          return { ratio: '1:1', name: undefined, prompt: String(value ?? '').trim() };
        })
        .filter((item) => item.prompt)
        .slice(0, 8);
      drafts.set(key, {
        category: String(row?.category ?? '').trim().slice(0, 40),
        categoryKeywords: String(row?.categoryKeywords ?? '').trim().slice(0, 120),
        keywordsEn: String(row?.keywordsEn ?? '').trim().slice(0, 160),
        titleRule: String(row?.titleRule ?? '').trim().slice(0, 300),
        imagePrompt: String(row?.imagePrompt ?? '').trim().slice(0, 500),
        carousel: ensure1688SuitePrompts(rawCarousel, String(row?.category ?? '').trim(), true),
      });
    }
    return drafts;
  }

  private extractDrafts(answer: string): Array<Record<string, unknown>> {
    const text = String(answer ?? '').trim();
    const candidates = [text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')];
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate) as { templates?: unknown };
        if (Array.isArray(parsed?.templates)) return parsed.templates as Array<Record<string, unknown>>;
      } catch {
        /* 试下一个候选 */
      }
    }
    return [];
  }

  private async saveTemplate(input: {
    id: string;
    draft: DraftTemplate;
    aliases: string[];
    categoryId: string;
    categoryName: string;
    categoryPath: string;
    sortOrder: number;
  }) {
    const id = input.id;
    const entity = this.repo.create({
      id,
      name: `AI · ${input.draft.category || input.categoryName || '新模板'}`.slice(0, 80),
      categoryId: input.categoryId,
      categoryName: input.categoryName.slice(0, 160),
      categoryPath: input.categoryPath.slice(0, 500),
      unit: 15,
      imageRatio: '1:1',
      // 产地留空：自动生成的模板不应该替用户编一个产地，写入时按采集资料或人工填
      originCountry: '',
      originProvince: '',
      titleRule: input.draft.titleRule,
      imagePrompt: input.draft.imagePrompt,
      packageNote: '按采集资料填写包装尺寸重量；缺失时留空并列入缺项。',
      manualNote: '按实际材质标注，不宣称未经证实的认证、功效或安全性。',
      groupName: 'AI 生成',
      boundCategories: input.categoryId
        ? [{ cid: input.categoryId, name: input.categoryName, path: input.categoryPath }]
        : [],
      carouselPrompts: input.draft.carousel.map((item) => ({ ratio: item.ratio || '1:1', name: item.name, prompt: item.prompt })),
      aliases: input.aliases,
      pricing: { ...DEFAULT_PRICING },
      defaultPackage: { ...DEFAULT_PACKAGE },
      selectedPids: [],
      attributeDefaults: [],
      isActive: false,
      sortOrder: input.sortOrder,
      updatedAt: new Date(),
    } as MiaoshouTemuTemplate);
    await this.repo.save(entity);
    return entity;
  }

  /** 实体 → 前端模板结构，字段与 `MiaoshouTemuTemplateService.toDto` 对齐 */
  private toDto(row: MiaoshouTemuTemplate): Record<string, unknown> {
    return {
      id: row.id,
      name: row.name,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      categoryPath: row.categoryPath,
      unit: row.unit,
      imageRatio: row.imageRatio,
      originCountry: row.originCountry ?? '',
      originProvince: row.originProvince ?? '',
      titleRule: row.titleRule ?? '',
      imagePrompt: row.imagePrompt ?? '',
      packageNote: row.packageNote ?? '',
      manualNote: row.manualNote ?? '',
      groupName: row.groupName || '通用模板',
      boundCategories: Array.isArray(row.boundCategories) ? row.boundCategories : [],
      carouselPrompts: Array.isArray(row.carouselPrompts) ? row.carouselPrompts : [],
      aliases: Array.isArray(row.aliases) ? row.aliases : [],
      pricing: { ...DEFAULT_PRICING, ...(row.pricing ?? {}) },
      defaultPackage: { ...DEFAULT_PACKAGE, ...(row.defaultPackage ?? {}) },
      selectedPids: row.selectedPids ?? [],
      attributeDefaults: Array.isArray(row.attributeDefaults) ? row.attributeDefaults : [],
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.getTime() : Date.now(),
    };
  }
}

interface DraftTemplate {
  category: string;
  categoryKeywords: string;
  /** 英文同义词：英文标题靠它在本地命中，不再每次都问模型 */
  keywordsEn: string;
  titleRule: string;
  imagePrompt: string;
  carousel: CarouselPrompt[];
}