import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MiaoshouTemuTemplate } from './entities/miaoshou-temu-template.entity';
import { BUILTIN_IMAGE_TEMPLATES, buildTemuImageRule } from './miaoshou-temu-builtin-templates';
import { normalizeAliases } from './miaoshou-template-keywords';
import { build1688SuitePrompts } from './temu/temu-1688-suite-presets';
import { ensureSixCarouselPrompts } from './temu/temu-carousel-presets';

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

/** 默认包装尺寸重量（cm / g）。全 0 = 不兜底，保持"资料缺失就留缺项"的旧行为。 */
const DEFAULT_PACKAGE = { length: 0, width: 0, height: 0, weight: 0 };

/** 两个真实妙手 Temu 类目（12140 雕像摆件、1014 笔筒）+ 内置类目生图模板，空表时自动种入。 */
const SEED_TEMPLATES: Array<Partial<MiaoshouTemuTemplate>> = [
  {
    id: 'seed-statue',
    name: '雕像摆件',
    categoryId: '12140',
    categoryName: '雕像摆件',
    categoryPath: '家居、厨房用品 > 家居装饰 > 家居装饰品 > 雕像摆件',
    unit: 15,
    imageRatio: '1:1',
    originCountry: '中国大陆',
    originProvince: '广东省',
    titleRule: '保留商品真实品名与关键规格，标题 100 字符内，不写促销词、不堆砌关键词。',
    imagePrompt: buildTemuImageRule('雕像摆件', '造型比例与表面涂装质感'),
    packageNote: '按采集资料包装尺寸填写，缺失时留空并列入缺项。',
    groupName: '通用模板',
    boundCategories: [{ cid: '12140', name: '雕像摆件', path: '家居、厨房用品 > 家居装饰 > 家居装饰品 > 雕像摆件' }],
    carouselPrompts: build1688SuitePrompts('雕像摆件'),
  },
  {
    id: 'seed-pen-holder',
    name: '笔筒',
    categoryId: '1014',
    categoryName: '笔筒',
    categoryPath: '办公用品 > 日常办公用品 > 办公桌面用品 > 桌面用品整理组合 > 笔筒',
    unit: 15,
    imageRatio: '1:1',
    originCountry: '中国大陆',
    originProvince: '广东省',
    titleRule: '标题突出材质与用途，100 字符内，中文品名直译，不加“爆款”“清仓”等词。',
    imagePrompt: buildTemuImageRule('笔筒', '材质工艺与桌面收纳容量'),
    packageNote: '按采集资料包装尺寸填写，缺失时留空并列入缺项。',
    groupName: '通用模板',
    boundCategories: [{ cid: '1014', name: '笔筒', path: '办公用品 > 日常办公用品 > 办公桌面用品 > 桌面用品整理组合 > 笔筒' }],
    carouselPrompts: build1688SuitePrompts('笔筒'),
  },
  ...BUILTIN_IMAGE_TEMPLATES.map((template) => ({
    ...template,
    // 新装库也按 1688 七槽出图，避免内置模板继续用旧的 6 张 Temu 口径
    carouselPrompts: build1688SuitePrompts(template.categoryName || template.name || ''),
  })),
];

export interface TemuTemplateInput {
  id?: string;
  name?: string;
  categoryId?: string;
  categoryName?: string;
  categoryPath?: string;
  unit?: number;
  imageRatio?: string;
  originCountry?: string;
  originProvince?: string;
  titleRule?: string;
  imagePrompt?: string;
  packageNote?: string;
  manualNote?: string;
  groupName?: string;
  boundCategories?: Array<{ cid: string; name: string; path?: string }> | null;
  carouselPrompts?: Array<{ ratio: string; prompt: string; name?: string }> | null;
  /** 匹配别名（中英同义词）：前端整表保存时要原样带回，否则编辑模板会把别名清空 */
  aliases?: string[] | null;
  defaultPackage?: { length?: number; width?: number; height?: number; weight?: number } | null;
  pricing?: Record<string, unknown> | null;
  selectedPids?: number[] | null;
  attributeDefaults?: Array<{ pid: number; vid: number }> | null;
}

/**
 * Temu 全托模板的服务端存储。
 *
 * 表里只放"怎么生成商品"的配置（类目、提示词、价格公式），
 * 不含任何商品数据；因此多店铺共用一套模板是安全的。
 */
@Injectable()
export class MiaoshouTemuTemplateService {
  private readonly logger = new Logger(MiaoshouTemuTemplateService.name);

  constructor(@InjectRepository(MiaoshouTemuTemplate) private readonly repo: Repository<MiaoshouTemuTemplate>) {}

  async list() {
    let rows = await this.repo.find({ order: { sortOrder: 'ASC' } });
    if (!rows.length) {
      rows = await this.seed();
      this.logger.log(`模板表为空，已种入 ${rows.length} 条默认模板`);
    }
    const active = rows.find((row) => row.isActive) ?? rows[0];
    return { list: rows.map((row) => this.toDto(row)), activeId: active?.id ?? '' };
  }

  /** 前端整表覆盖保存：新增/更新 + 删除已移除的模板，一次事务语义。 */
  async bulkSave(payload: { templates?: TemuTemplateInput[]; activeId?: string }) {
    const templates = Array.isArray(payload.templates) ? payload.templates : [];
    if (!templates.length) throw new BadRequestException('模板列表不能为空，至少保留一个模板');
    const kept: string[] = [];
    for (const [index, input] of templates.entries()) {
      const id = String(input.id ?? '').trim();
      if (!id) throw new BadRequestException(`第 ${index + 1} 个模板缺少 id`);
      kept.push(id);
      await this.repo.save(this.toEntity(id, input, index));
    }
    const existing = await this.repo.find();
    const removed = existing.filter((row) => !kept.includes(row.id)).map((row) => row.id);
    if (removed.length) await this.repo.delete(removed);

    const activeId = String(payload.activeId ?? '').trim();
    await this.applyActive(kept.includes(activeId) ? activeId : kept[0]);
    return this.list();
  }

  async activate(id: string) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new BadRequestException('模板不存在');
    await this.applyActive(id);
    return this.list();
  }

  async remove(id: string) {
    const total = await this.repo.count();
    if (total <= 1) throw new BadRequestException('至少保留一个模板');
    await this.repo.delete(id);
    return this.list();
  }

  private async seed() {
    const rows = SEED_TEMPLATES.map((seed, index) =>
      this.repo.create({
        ...seed,
        isActive: index === 0,
        sortOrder: index,
        pricing: { ...DEFAULT_PRICING },
        defaultPackage: { ...DEFAULT_PACKAGE },
        selectedPids: [],
        attributeDefaults: [],
        updatedAt: new Date(),
      } as MiaoshouTemuTemplate),
    );
    await this.repo.save(rows);
    return this.repo.find({ order: { sortOrder: 'ASC' } });
  }

  private async applyActive(id: string) {
    await this.repo.createQueryBuilder().update().set({ isActive: false }).where('isActive = :flag', { flag: true }).execute();
    await this.repo.update({ id }, { isActive: true });
  }

  /** 兜底尺寸只收正数，并做量纲防护：厘米不超过 500、克不超过 100000。 */
  private normalizePackage(input?: { length?: number; width?: number; height?: number; weight?: number } | null) {
    const pick = (value: unknown, max: number) => {
      const num = Number(value);
      if (!Number.isFinite(num) || num <= 0) return 0;
      return Math.round(Math.min(num, max) * 100) / 100;
    };
    return {
      length: pick(input?.length, 500),
      width: pick(input?.width, 500),
      height: pick(input?.height, 500),
      weight: pick(input?.weight, 100000),
    };
  }

  private toEntity(id: string, input: TemuTemplateInput, index: number): MiaoshouTemuTemplate {
    return this.repo.create({
      id,
      name: String(input.name ?? '').slice(0, 80),
      categoryId: String(input.categoryId ?? '').slice(0, 40),
      categoryName: String(input.categoryName ?? '').slice(0, 160),
      categoryPath: String(input.categoryPath ?? '').slice(0, 500),
      unit: Number(input.unit) || 15,
      imageRatio: String(input.imageRatio ?? '1:1').slice(0, 20),
      originCountry: String(input.originCountry ?? '').slice(0, 80),
      originProvince: String(input.originProvince ?? '').slice(0, 80),
      titleRule: input.titleRule ?? '',
      imagePrompt: input.imagePrompt ?? '',
      packageNote: input.packageNote ?? '',
      manualNote: input.manualNote ?? '',
      groupName: String(input.groupName ?? '通用模板').slice(0, 40) || '通用模板',
      boundCategories: Array.isArray(input.boundCategories)
        ? input.boundCategories
          .map((item) => ({ cid: String(item?.cid ?? ''), name: String(item?.name ?? ''), path: String(item?.path ?? '') }))
          .filter((item) => item.cid)
          .slice(0, 40)
        : [],
      carouselPrompts: Array.isArray(input.carouselPrompts)
        ? input.carouselPrompts
          .map((item) => ({
            ratio: String(item?.ratio ?? '1:1'),
            prompt: String(item?.prompt ?? '').trim(),
            // 名字要存下来：前端页签（1-封面图…6-尺寸图）靠它显示，丢了就退回默认序号
            ...(item?.name ? { name: String(item.name).slice(0, 20) } : {}),
          }))
          .filter((item) => item.prompt)
          .slice(0, 20)
        : [],
      aliases: normalizeAliases(...(Array.isArray(input.aliases) ? input.aliases : [])),
      pricing: input.pricing && typeof input.pricing === 'object' ? input.pricing : { ...DEFAULT_PRICING },
      defaultPackage: this.normalizePackage(input.defaultPackage),
      selectedPids: Array.isArray(input.selectedPids) ? input.selectedPids.map(Number).filter((pid) => Number.isFinite(pid) && pid > 0) : [],
      attributeDefaults: Array.isArray(input.attributeDefaults)
        ? input.attributeDefaults
          .map((item) => ({ pid: Number(item?.pid), vid: Number(item?.vid) }))
          .filter((item) => Number.isFinite(item.pid) && item.pid > 0 && Number.isFinite(item.vid) && item.vid > 0)
        : [],
      sortOrder: index,
      updatedAt: new Date(),
    });
  }

  /** 实体 → 前端 TemuTemplate：补齐前端需要的空值形态，避免 undefined 漂到模板里。 */
  private toDto(row: MiaoshouTemuTemplate) {
    return {
      id: row.id,
      name: row.name,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      categoryPath: row.categoryPath,
      unit: row.unit,
      imageRatio: row.imageRatio,
      originCountry: row.originCountry,
      originProvince: row.originProvince,
      titleRule: row.titleRule ?? '',
      imagePrompt: row.imagePrompt ?? '',
      packageNote: row.packageNote ?? '',
      manualNote: row.manualNote ?? '',
      groupName: row.groupName || '通用模板',
      boundCategories: Array.isArray(row.boundCategories) ? row.boundCategories : [],
      // 一套 = 7 张 1688 槽位 + 1 张项目尺寸图：老模板已有 6 条时原样保留，
      // 空模板直接给 1688 预设；避免在读取时把用户的自定义提示词覆盖掉。
      carouselPrompts: row.carouselPrompts?.length
        ? ensureSixCarouselPrompts(row.carouselPrompts, row.categoryName || row.name)
        : build1688SuitePrompts(row.categoryName || row.name),
      aliases: Array.isArray(row.aliases) ? row.aliases : [],
      pricing: { ...DEFAULT_PRICING, ...(row.pricing ?? {}) },
      defaultPackage: this.normalizePackage(row.defaultPackage),
      selectedPids: row.selectedPids ?? [],
      attributeDefaults: Array.isArray(row.attributeDefaults) ? row.attributeDefaults : [],
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.getTime() : Date.now(),
    };
  }
}
