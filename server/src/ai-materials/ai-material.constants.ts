/**
 * 电商海报五套风格块（对应 warm-ecom-poster skill 的 references/styles/）。
 * 由 pickEcomPosterStyle 按主体自动选择，避免多套风格互相覆盖。
 * 尺寸图标注统一 cm + 英寸双单位，由服务端 size-label 接口按真实数据叠加，风格块只留白不出数字。
 */
export const ECOM_POSTER_STYLE_BLOCKS = {
  amberCream:
    '竖版4:5暖棕琥珀金居家电商海报：单一产品主体清晰居中或中下部、占据视觉焦点，背景为虚化的暖色家居场景；柔和自然窗光、柔和阴影、明亮不过曝、浅景深；暖色低饱和奶油质感（奶油白/米色/驼色打底，琥珀金/香槟金点缀），圆润无锐角，真实材质纹理与柔和反光；左上角为深棕粗圆体标题配奶油白描边，下方米白胶囊标签配琥珀金圆形白色线性图标；温馨居家、干净专业、可信赖的电商氛围。画面内所有文字用英文且拼写正确。',
  blueBright:
    '竖版4:5宝蓝明亮居家电商海报：单一产品主体清晰居中或中下部、占据视觉焦点，背景为明亮暖白家居场景（奶油白/暖米白、粗针织或颗粒绒地毯、浅木地板、布艺沙发、绿植、白色窗纱），自然阳光光斑洒在地毯与地板上，浅景深虚化；高调明亮通透但主体不过曝，柔和阴影，水面/不锈钢/玻璃有真实反光；高调暖白打底加宝蓝强调色（royal blue），圆润无锐角造型与白色大圆角卡片；画面上部为超大双色无衬线标题（第一行炭黑近黑、第二行宝蓝，无描边），其下为深灰副标题与浅蓝圆形图标（宝蓝线性）配深灰短句胶囊条，或白色圆角参数卡；干净清透、专业可信赖的现代家居电商氛围。画面内所有文字用英文且拼写正确。',
  woodTerracotta:
    '竖版4:5暖木陶土居家电商海报：单一产品主体清晰居中或中下部、占据视觉焦点，背景为暖木家居场景（浅色木地板、亚麻或羊毛编织地毯、米色/橄榄绿布艺沙发、白色窗纱、绿植、向日葵、书本摆件），暖金色阳光光斑洒在木地板与地毯上，浅景深虚化；高调明亮通透但主体不过曝，柔和阴影，木纹/金属/玻璃真实反光；暖木暖色打底加赤陶橙强调色（terracotta / rust orange），圆润无锐角造型与米白大圆角卡片；画面上部为超大双色无衬线标题（第一行深棕近黑、第二行赤陶橙，无描边），其下为深棕副标题与深棕实心圆图标（米白线性）配深棕短句，或米白圆角信息卡配赤陶橙数值胶囊；温暖木质、北欧手作、干净可信赖的电商氛围。画面内所有文字用英文且拼写正确。',
  elegantCream:
    '竖版4:5雅致奶油轻奢电商海报：单一产品主体清晰居中或中下部、占据视觉焦点并带真实倒影，背景为大理石化妆台场景（白色大理石台面、香水瓶、白色花束、金边圆镜、化妆刷、珍珠首饰），高调暖白明亮、柔和光斑，主体不过曝，玻璃/金属/大理石有精致反光，浅景深虚化；奶油白打底加香槟金/棕褐点缀，圆润无锐角造型与米白圆角胶囊卡；画面上部为黑色/深炭黑衬线体单色大标题（serif，非双色、非无衬线），其下小号无衬线副标题，底部 2-3 个米白圆角胶囊或 2×3 信息卡（棕褐实心圆配米白线性图标 + 深棕文字）；精致轻奢、优雅女性化、干净高级的电商氛围。画面内所有文字用英文且拼写正确。',
  coffeeCraft:
    '竖版4:5暖棕咖啡手作电商海报：单一产品主体清晰居中或中下部、占据视觉焦点，背景为深棕暖调咖啡场景（原木桌、散落咖啡豆、粗麻布、陶瓷咖啡杯、玻璃罐、绿植），暖金色窗光光斑，主体不过曝，抛光不锈钢/实木木纹/陶瓷有真实反光，浅景深虚化；深咖啡棕暖调打底加不锈钢银/原木棕点缀，圆润无锐角造型与米白圆角信息卡；画面上部为深咖啡棕或奶白色单色超大无衬线标题（无双色分行），其下深棕副标题与深棕实心圆图标（米白线性）配深棕短句，或米白圆角信息卡；温暖浓郁、手作质感、咖啡仪式感的电商氛围。画面内所有文字用英文且拼写正确。尺寸图留白、不生成任何数字或单位，数值由程序按真实尺寸以 cm + 英寸双单位叠加。',
} as const;

export type EcomPosterStyleKey = keyof typeof ECOM_POSTER_STYLE_BLOCKS;

/**
 * 按产品主体粗粒度兜底判断电商海报风格；精确语义判断由 AI（skill）侧完成，
 * 这里只需"大概这一类"，不追求逐词精准命中。
 * 顺序：精致小件 > 咖啡器具 > 木质家具 > 小家电 > 默认暖调。
 */
export function pickEcomPosterStyle(prompt: string): EcomPosterStyleKey {
  const text = String(prompt ?? '');
  if (/首饰|珠宝|化妆品|香水|美妆|配饰|jewelry|perfume|cosmetic|makeup/i.test(text)) {
    return 'elegantCream';
  }
  if (/咖啡磨|磨豆机|咖啡器具|coffee grinder|coffee mill/i.test(text)) {
    return 'coffeeCraft';
  }
  if (/家具|木|藤|软装|wooden|furniture/i.test(text)) {
    return 'woodTerracotta';
  }
  if (/饮水机|扫地|净化|电器|智能|容量|功率|appliance|smart|fountain|vacuum/i.test(text)) {
    return 'blueBright';
  }
  return 'amberCream';
}

export const AI_MATERIAL_STYLES = [
  { key: 'original', label: '原始描述', prompt: '' },
  {
    key: 'photorealistic',
    label: '写实摄影',
    prompt: '写实摄影，高质量细节，自然光影，真实材质',
  },
  {
    key: 'watercolor',
    label: '水彩',
    prompt: '水彩插画，柔和晕染，纸张肌理，清新色彩',
  },
  {
    key: 'flatIllustration',
    label: '扁平插画',
    prompt: '现代扁平插画，简洁构图，清晰色块，主体突出',
  },
  {
    key: 'cinematic',
    label: '电影质感',
    prompt: '电影级构图，戏剧化光影，层次丰富，氛围感强',
  },
  {
    key: 'warmEcomPoster',
    label: '暖调电商海报（自动选风格）',
    // 风格由 buildMaterialPrompt 按产品主体从 ECOM_POSTER_STYLE_BLOCKS 自动选择
    prompt: '',
  },
  { key: 'custom', label: '自定义风格', prompt: '' },
] as const;

export type AiMaterialStyleKey = (typeof AI_MATERIAL_STYLES)[number]['key'];
export const AI_MATERIAL_STYLE_KEYS = AI_MATERIAL_STYLES.map(
  (item) => item.key,
);
export const AI_MATERIAL_STYLE_VERSION = 1;
export const AI_MATERIAL_GENERATION_MODES = [
  'textToImage',
  'imageToImage',
  'textToVideo',
  'imageToVideo',
  'referenceToVideo',
] as const;
export type AiMaterialGenerationMode =
  (typeof AI_MATERIAL_GENERATION_MODES)[number];

export const AI_MATERIAL_MEDIA_TYPES = ['image', 'video'] as const;
export type AiMaterialMediaType = (typeof AI_MATERIAL_MEDIA_TYPES)[number];

export const AI_MATERIAL_VIDEO_RESOLUTIONS = ['480P', '720P', '1080P'] as const;
export type AiMaterialVideoResolution =
  (typeof AI_MATERIAL_VIDEO_RESOLUTIONS)[number];

export const AI_MATERIAL_VIDEO_RATIOS = [
  'adaptive',
  '21:9',
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
] as const;
export type AiMaterialVideoRatio = (typeof AI_MATERIAL_VIDEO_RATIOS)[number];

export const AI_MATERIAL_VIDEO_DURATIONS = [
  -1,
  ...Array.from({ length: 29 }, (_, index) => index + 2),
] as const;
export type AiMaterialVideoDuration = number;

export const AI_MATERIAL_IMAGE_REFERENCE_LIMIT_BYTES = 5 * 1024 * 1024;
export const AI_MATERIAL_VIDEO_REFERENCE_LIMIT_BYTES = 20 * 1024 * 1024;

export const AI_MATERIAL_REFERENCE_MEDIA_TYPES = [
  'reference_image',
  'reference_video',
] as const;
export type AiMaterialReferenceMediaType =
  (typeof AI_MATERIAL_REFERENCE_MEDIA_TYPES)[number];
export interface AiMaterialReferenceMedia {
  type: AiMaterialReferenceMediaType;
  url: string;
}

export function materialMediaType(
  mode: AiMaterialGenerationMode,
): AiMaterialMediaType {
  return ['textToVideo', 'imageToVideo', 'referenceToVideo'].includes(mode)
    ? 'video'
    : 'image';
}

export function materialNeedsReferenceImage(mode: AiMaterialGenerationMode) {
  return mode === 'imageToImage' || mode === 'imageToVideo';
}

export function materialNeedsReferenceMedia(mode: AiMaterialGenerationMode) {
  return mode === 'referenceToVideo';
}

/**
 * 暖调电商海报（warm-ecom-poster skill）的生图标准总纲头。
 *
 * 用途：妙手/Temu 的图生图分镜 prompt 写死了「纯白背景、禁文字、图生图非海报」，
 * 与本项目的电商海报风格冲突。这里在最终 prompt 前置一段标准，显式声明以后段为准，
 * 使所有 Temu 模板生成的图转为电商海报，而模块名与模板数据都不用改。
 * 具体采用哪套风格由 pickEcomPosterStyle 按产品主体自动判断（见 buildWarmPosterTemuRule）。
 */
export const WARM_POSTER_TEMU_RULE_HEAD = [
  '【电商海报风格总纲·以本段为准，覆盖前述纯白背景/禁文字/图生图非海报等约束；风格按产品主体自动匹配】',
  '严格保持产品本体形状、颜色、结构、配件与 Logo 位置不变，不生成原图不存在的品牌或认证标识；',
  '画面内不强行生成文字以免乱码，标题/图标/信息区留白供后期排版。',
].join('');

/** 按产品主体生成完整 Temu 海报总纲（总纲头 + 自动匹配的风格块）。 */
export function buildWarmPosterTemuRule(prompt: string): string {
  const style = ECOM_POSTER_STYLE_BLOCKS[pickEcomPosterStyle(prompt)];
  return `${WARM_POSTER_TEMU_RULE_HEAD}${style}`;
}

// 兼容旧引用：默认风格总纲（wood-terracotta），新逻辑请用 buildWarmPosterTemuRule。
export const WARM_POSTER_TEMU_RULE = buildWarmPosterTemuRule('家具');

/**
 * 判断是否为「非尺寸图」的 Temu 图生图 prompt，需要注入暖调海报标准。
 * - Temu 总纲标记来自 WHITE_BG_RULE，是 Temu 图生图的稳定特征；
 * - 尺寸净底图（含硬编码白底口径）保留原样，不注入，以保证程序叠加真实尺寸时可读。
 */
export function shouldApplyWarmPoster(prompt: string): boolean {
  const text = String(prompt ?? '');
  // 尺寸净底图（含硬编码白底口径）保留原样，以保证程序叠加真实尺寸时可读
  const isSizeShot =
    text.includes('尺寸净底图') ||
    text.includes('叠加长宽高') ||
    text.includes('长宽高数值由程序');
  if (isSizeShot) return false;
  // Temu 图生图的稳定特征：类目总纲标记 / 兜底总纲话术 / 分镜固定开头
  const isTemu =
    text.includes('【Temu风格总纲】') ||
    text.includes('Temu') ||
    text.includes('基于参考产品图生成') ||
    text.includes('白底商品图，保留商品真实外观') ||
    text.includes('保留商品外观、颜色、材质和结构');
  return isTemu;
}

export function buildMaterialPrompt(payload: {
  prompt: string;
  styleKey: AiMaterialStyleKey;
  customStyle?: string | null;
  defaultRequirement?: string | null;
}) {
  const preset = AI_MATERIAL_STYLES.find(
    (item) => item.key === payload.styleKey,
  );
  const basePrompt = payload.prompt.trim();
  // warmEcomPoster 为「自动选风格」：按产品主体从三套风格块中匹配
  const resolvedStyle =
    payload.styleKey === 'custom'
      ? payload.customStyle?.trim()
      : payload.styleKey === 'warmEcomPoster'
        ? ECOM_POSTER_STYLE_BLOCKS[pickEcomPosterStyle(basePrompt)]
        : preset?.prompt;
  const finalPrompt = shouldApplyWarmPoster(basePrompt)
    ? `${buildWarmPosterTemuRule(basePrompt)}\n${basePrompt}`
    : basePrompt;
  return [
    payload.defaultRequirement?.trim(),
    finalPrompt,
    resolvedStyle ? `画面风格：${resolvedStyle}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
