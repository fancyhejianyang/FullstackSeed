import { activateMiaoshouTemplate, listMiaoshouTemplates, saveMiaoshouTemplates } from '@/api/sourcing';
import { DEFAULT_PRICING } from './pricing';
import type { DefaultPackage, TemuTemplate } from './types';
import { buildCarouselDrafts, ensureSixCarousels } from './workbench/carousel-presets';

/** 广东省在妙手产地字典里的地区 ID；省份字段只认这个，不认名字。 */
const DEFAULT_ORIGIN_PROVINCE = '43000000000006';

/** 默认包装尺寸重量（cm / g）：全 0 表示不兜底。 */
const DEFAULT_PACKAGE: DefaultPackage = { length: 0, width: 0, height: 0, weight: 0 };

/**
 * Temu 图生图总要求（5 段式），与服务端 WHITE_BG_RULE、文档附录同一口径。
 * 前端 seed/create 用它兜底，避免服务端返回前界面显示旧短句提示词。
 */
export const TEMU_IMAGE_RULE = [
  '【Temu风格总纲】基于参考产品图生成 Temu 跨境电商商品图，图生图而非海报：产品清楚、卖点直接、手机端一眼看懂；画面简洁明亮、背景干净不抢产品，主体放大完整露出，信息区留白便于后期排版；',
  '【主体与卖点】商品完整露出、占画面主体不拍小；只讲一个可验证卖点，不堆元素、不做海报式排版；',
  '【限制词】以采集实拍图为唯一事实，严格保持商品形状、颜色、材质、纹理、数量、结构与标签文字不变；不重绘、不变形、不增减配件，不生成原图里没有的文字、品牌、认证标识；只允许改变背景、布光、机位与构图；',
  '【画面与规格】清除指纹、灰尘与瑕疵，商品干净崭新、边缘清晰锐利；光线柔和均匀，商品与场景光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合不留痕迹；主图 1:1 纯白 RGB(255,255,255) 无缝背景、主体居中占 85%-90%、长边≥1600px；禁止文字、水印、Logo、边框、价格标签、促销符号、拼贴与模特；',
  '【材质提示】按主材质补一句布光即可，不堆专业摄影参数：织物保留纹理与绒面、硬表面控制高光不过曝、玻璃控制反光。',
].join('');

// v2：v1 里缓存的 seed 提示词是旧口径（短句 imagePrompt / 旧尺寸参照图），
// 升键名强制丢弃旧缓存，让界面用新 seed + 服务端新模板重画。
const TEMPLATE_KEY = 'miaoshou.temu.templates.v2';
const ACTIVE_KEY = 'miaoshou.temu.activeTemplate.v2';

/** 预置两个真实妙手 Temu 类目，取自妙手类目树检索（12140 雕像摆件、1014 笔筒）。 */
const SEED_TEMPLATES: TemuTemplate[] = [
  {
    id: 'seed-statue',
    name: '雕像摆件',
    categoryId: '12140',
    categoryName: '雕像摆件',
    categoryPath: '家居、厨房用品 > 家居装饰 > 家居装饰品 > 雕像摆件',
    unit: 15,
    imageRatio: '1:1',
    originCountry: 'CN',
    originProvince: DEFAULT_ORIGIN_PROVINCE,
    titleRule: '保留商品真实品名与关键规格，标题 100 字符内，不写促销词、不堆砌关键词。',
    imagePrompt: TEMU_IMAGE_RULE,
    packageNote: '按采集资料包装尺寸填写，缺失时留空并列入缺项。',
    manualNote: '',
    groupName: '通用模板',
    boundCategories: [],
    carouselPrompts: buildCarouselDrafts('雕像摆件'),
    aliases: [],
    defaultPackage: { ...DEFAULT_PACKAGE },
    pricing: { ...DEFAULT_PRICING },
    selectedPids: [],
    attributeDefaults: [],
    updatedAt: Date.now(),
  },
  {
    id: 'seed-pen-holder',
    name: '笔筒',
    categoryId: '1014',
    categoryName: '笔筒',
    categoryPath: '办公用品 > 日常办公用品 > 办公桌面用品 > 桌面用品整理组合 > 笔筒',
    unit: 15,
    imageRatio: '1:1',
    originCountry: 'CN',
    originProvince: DEFAULT_ORIGIN_PROVINCE,
    titleRule: '标题突出材质与用途，100 字符内，中文品名直译，不加“爆款”“清仓”等词。',
    imagePrompt: TEMU_IMAGE_RULE,
    packageNote: '按采集资料包装尺寸填写，缺失时留空并列入缺项。',
    manualNote: '',
    groupName: '通用模板',
    boundCategories: [],
    carouselPrompts: buildCarouselDrafts('笔筒'),
    aliases: [],
    defaultPackage: { ...DEFAULT_PACKAGE },
    pricing: { ...DEFAULT_PRICING },
    selectedPids: [],
    attributeDefaults: [],
    updatedAt: Date.now(),
  },
];

export function createTemplate(name = '新模板'): TemuTemplate {
  return {
    id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    categoryId: '',
    categoryName: '',
    categoryPath: '',
    unit: 15,
    imageRatio: '1:1',
    originCountry: 'CN',
    originProvince: DEFAULT_ORIGIN_PROVINCE,
    titleRule: '',
    imagePrompt: '',
    packageNote: '',
    manualNote: '',
    groupName: '通用模板',
    boundCategories: [],
    carouselPrompts: buildCarouselDrafts(name),
    aliases: [],
    defaultPackage: { ...DEFAULT_PACKAGE },
    pricing: { ...DEFAULT_PRICING },
    selectedPids: [],
    attributeDefaults: [],
    updatedAt: Date.now(),
  };
}

function seeds(): TemuTemplate[] {
  return SEED_TEMPLATES.map((item) => ({ ...item, pricing: { ...item.pricing }, defaultPackage: { ...item.defaultPackage } }));
}

/**
 * 模板以服务端为权威，localStorage 只当离线缓存：
 * 打开页面先用缓存秒出界面，随后用接口结果覆盖，后端挂了也不至于空白。
 */
export function readCachedTemplates(): TemuTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATE_KEY);
    if (!raw) return seeds();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return seeds();
    // 老缓存里没有 defaultPackage 等新字段，统一补默认值再用，避免界面拿到 undefined
    return normalizeList(parsed);
  } catch {
    return seeds();
  }
}

export function readCachedActiveId(): string {
  try { return localStorage.getItem(ACTIVE_KEY) ?? ''; } catch { return ''; }
}

export function cacheTemplates(templates: TemuTemplate[], activeId?: string) {
  try {
    localStorage.setItem(TEMPLATE_KEY, JSON.stringify(templates));
    if (activeId !== undefined) localStorage.setItem(ACTIVE_KEY, activeId);
  } catch { /* 隐私模式写不进去就算了，不影响主流程 */ }
}

function normalizeList(list: unknown): TemuTemplate[] {
  if (!Array.isArray(list) || !list.length) return seeds();
  return (list as Array<Record<string, unknown>>).map((row) => ({
    ...createTemplate(String(row.name ?? '模板')),
    ...(row as unknown as Partial<TemuTemplate>),
    pricing: { ...DEFAULT_PRICING, ...((row.pricing as Partial<TemuTemplate['pricing']>) ?? {}) },
    defaultPackage: { ...DEFAULT_PACKAGE, ...((row.defaultPackage as Partial<DefaultPackage>) ?? {}) },
    aliases: Array.isArray(row.aliases) ? (row.aliases as unknown[]).map((item) => String(item ?? '')).filter(Boolean) : [],
    selectedPids: Array.isArray(row.selectedPids) ? (row.selectedPids as number[]) : [],
    attributeDefaults: Array.isArray(row.attributeDefaults)
      ? (row.attributeDefaults as Array<{ pid: number; vid: number }>).filter((item) => Number(item?.pid) > 0 && Number(item?.vid) > 0)
      : [],
    carouselPrompts: ensureSixCarousels(
      Array.isArray(row.carouselPrompts) ? (row.carouselPrompts as TemuTemplate['carouselPrompts']) : [],
      String(row.categoryName ?? row.name ?? ''),
    ),
  }));
}

export async function fetchTemplates(): Promise<{ templates: TemuTemplate[]; activeId: string }> {
  const response = await listMiaoshouTemplates();
  const payload = (response as unknown as { data?: { list?: unknown; activeId?: string }; list?: unknown }) ?? {};
  const body = payload.data ?? payload;
  const templates = normalizeList((body as { list?: unknown }).list);
  const activeId = String((body as { activeId?: string }).activeId ?? '') || templates[0]?.id || '';
  cacheTemplates(templates, activeId);
  return { templates, activeId };
}

/** 整表保存：模板增删改都走这里，失败时保留本地缓存并抛出，让界面提示。 */
export async function pushTemplates(templates: TemuTemplate[], activeId: string): Promise<void> {
  cacheTemplates(templates, activeId);
  await saveMiaoshouTemplates({ templates: templates as unknown as Array<Record<string, unknown>>, activeId });
}

export async function activateTemplate(id: string): Promise<void> {
  localStorage.setItem(ACTIVE_KEY, id);
  await activateMiaoshouTemplate(id);
}

export interface WorkbenchSettings {
  aiConfigId?: number;
  imageAiConfigId?: number;
  shopId?: number;
  /** 发布目标：平台固定 Temu（妙手 pddkj 站点即 Temu 全托），模式可选全托 / 半托 */
  publishPlatform?: string;
  publishMode?: string;
  /** 写入位置：draft=只进妙手未发布，publish=直接推到店铺后台 */
  writeTarget?: 'draft' | 'publish';
  /** 题图张数，补图与"图片不足"判断都用它 */
  imageCount?: number;
  skuImageEnabled?: boolean;
  /** 自动标题字符区间，[最小, 最大] */
  titleLength?: [number, number];
  useOfficialAttributes?: boolean;
  keepCollectPrice?: boolean;
  autoGenerateImage?: boolean;
  imageProduct?: string;
  /** 并发处理数：AI 转换单次两三分钟，太大会把妙手限流打满 */
  concurrency?: number;
  /** 批量处理时按商品自动匹配模板，不再全批共用当前模板 */
  autoMatchTemplate?: boolean;
  /** 模板库里没有对应类目时，让 AI 按商品现场生成一套模板 */
  autoCreateTemplate?: boolean;
}

const SETTINGS_KEY = 'miaoshou.temu.settings.v1';

export const DEFAULT_SETTINGS: Required<Omit<WorkbenchSettings, 'aiConfigId' | 'imageAiConfigId' | 'shopId'>> = {
  publishPlatform: 'Temu',
  publishMode: '全托',
  writeTarget: 'draft',
  imageCount: 8,
  skuImageEnabled: false,
  titleLength: [56, 85],
  useOfficialAttributes: true,
  keepCollectPrice: true,
  autoGenerateImage: false,
  imageProduct: 'image2',
  concurrency: 2,
  autoMatchTemplate: true,
  autoCreateTemplate: true,
};

export function loadSettings(): WorkbenchSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as WorkbenchSettings) } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: WorkbenchSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
