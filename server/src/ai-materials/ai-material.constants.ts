import {
  build1688SuiteRule,
  is1688SuitePrompt,
  strip1688Marker,
} from '../channels/miaoshou/temu/temu-1688-suite-presets';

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
 * 与本项目的电商海报风格冲突。这段总纲会**追加在原分镜 prompt 之后**（模型对靠后的
 * 指令权重更高，放前面会被后面的白底指令压过），显式声明冲突时以本段为准。
 * 具体采用哪套风格由 pickEcomPosterStyle 按产品主体自动判断（见 buildWarmPosterTemuRule）。
 */
export const WARM_POSTER_TEMU_RULE_HEAD = [
  '【电商海报风格总纲·最高优先级：与前述任何「纯白背景 / 白底 / 无缝影棚 / 图生图非海报 / 信息区留白 / 禁止文字」要求冲突时，一律以本段为准】',
  '严禁纯白、白底、无缝白幕或影棚背景；必须把背景完全重绘为下述暖调实景——即使参考图本身是白底商品图，也不要保留其白色背景；',
  // 这里是效果关键：只写"留白不生成文字"会退化成静物商品摄影，丢掉参考图最主要的识别点（大标题 + 图标条）
  '必须是一张已经排好版的电商海报，不是静物商品摄影：上/侧部有占画面高度 12%–22% 的超大英文标题（2–4 个单词，单色），其下一行副标题（不超过 8 个单词），产品旁或底部配 2–4 个圆形图标 + 短标签，或 2–4 张米白圆角信息卡；',
  '标题与标签只用简短英文单词，逐字母拼写正确；不生成数字、单位、长句、乱码或无意义字母组合（尺寸数值由后期程序叠加，画面留空即可）；',
  '产品要占足画面、不要缩成角落里的小摆件：主体高度约占画面 40%–60%，居中或中下部，清晰锐利、材质细节可辨；',
  // 参考图的"细节感"来自场景纵深与实物微观痕迹，不是把产品放大而已
  '画面要有真实的生活细节与空间纵深，不要做成干净的产品摆拍：至少三层空间——前景一两件虚化的道具（织物、叶片、豆子、书角、花瓣），中景产品（画面最清晰），背景环境（窗光、家具、绿植、墙面或地板肌理）；参考图里看得见的实物细节（按键、接口、缝线、木纹、釉面、铭牌、配件）必须保留且清晰可辨，不要抹平成纯色块；',
  '同套多张之间必须换机位、换景别、换场景角落：不要每张都用同一个相机高度与同一块背景；允许在一张里加圆形局部放大图（inset）把材质或结构放大，用细线连到主体对应位置；',
  // 参考图的生活场景都是"真人在家用它"：背景元素多但要虚化，别做成空场景摆拍
  '若是生活场景分镜：必须有一位真人半身或大半身入画，正在自然地使用这件产品（手上有真实动作，居家针织或家居服，不看镜头，不遮挡产品），并让人一眼看出空间用途（厨房餐桌 / 客厅沙发 / 卧室梳妆台 / 书桌 / 宠物活动区）；背景至少 6 件可辨识的家居元素（沙发、书架、橱柜、窗帘、绿植、地毯、挂画、落地灯），全部虚化只做氛围衬托，任何一件都不能比产品更清晰；',
  '严格保持产品本体形状、颜色、结构、配件与 Logo 位置不变，不生成原图不存在的品牌或认证标识；',
].join('');

/**
 * 把 Temu 分镜里写死的「白底 / 禁文字 / 非海报 / 不加道具」指令改写成海报口径。
 *
 * 光靠后置总纲压不住：一条分镜里「纯白」会出现 3–4 次（白底主图、1:1 纯白无缝背景、
 * 禁止文字、不做海报式排版），模型仍会挑其中几条执行，实测就是 6 张里混着白底图。
 * 所以在注入总纲前先按语义替换掉这些冲突句，让整条 prompt 只有一个方向。
 * 只在 shouldApplyWarmPoster 为真（非尺寸净底图）时调用。
 */
const POSTER_PROMPT_REWRITES: Array<[RegExp, string]> = [
  // 分镜名里的"白底主图/白底商品图"也要换成海报口径，否则开头就给了白底暗示
  [/白底主图/g, '海报主图'],
  [/白底商品图/g, '商品海报'],
  // 背景：白底 / 浅灰 / 浅色 → 暖调实景。
  // 白色常写成"纯白无缝背景 RGB(255,255,255)"，色值必须一起吃掉，否则会剩下"暖调实景背景 RGB(255,255,255)"。
  [/纯白无缝背景(?:\s*RGB\(\s*255\s*,\s*255\s*,\s*255\s*\))?/gi, '暖调实景背景'],
  [/纯白\s*RGB\(\s*255\s*,\s*255\s*,\s*255\s*\)\s*无缝背景/gi, '暖调实景背景'],
  [/纯白(?:色)?背景(?:\s*RGB\(\s*255\s*,\s*255\s*,\s*255\s*\))?/gi, '暖调实景背景'],
  [/浅灰无缝背景|浅灰背景|浅色背景|干净浅色背景/g, '暖调实景背景'],
  // 兜底：其它位置残留的纯白色值一律清掉
  [/\s*RGB\(\s*255\s*,\s*255\s*,\s*255\s*\)/gi, ''],
  // 版式：Temu 的"非海报 / 留白"口径 → 海报版式
  [/图生图而非海报[：:]?/g, '电商海报：'],
  [/信息区留白便于后期排版/g, '上部预留标题与图标条位置并直接完成排版'],
  [/不堆元素、不做海报式排版/g, '版式克制、元素服务于卖点，但必须按电商海报版式排好标题与图标条'],
  [/不做海报式排版/g, '按电商海报版式排版'],
  // 尺寸图专用：允许标题但不能有数字；白底才需要"无投影"，场景图要有自然投影
  [
    /不生成任何数字、刻度、箭头、文字或参照物/g,
    '不生成任何数字、刻度、箭头或参照物，标题仅限 2–4 个英文单词',
  ],
  [/无投影无阴影/g, '柔和自然投影'],
  [/留白供程序按 SKU 真实尺寸叠加长宽高/g, '干净留白供程序叠加尺寸标注'],
  // 画幅：尺寸图保持 1:1（模板 ratio 就是 1:1），这里只收窄套图里白底图的塞满占比
  [/主体居中占\s*85%\s*-\s*90%/g, '主体居中、细节清晰'],
  [/占画面\s*85%\s*-\s*90%/g, '占画面约一半'],
  // 文字：Temu 是"文字+水印+Logo 全禁"，海报只该禁水印这些。
  // 必须先处理"禁止文字、"这个并列前缀，否则会把"水印、Logo"变成被允许的东西。
  [/禁止文字[、,]/g, '禁止'],
  [/禁止文字/g, '只允许海报必需的英文标题与短标签，逐字母拼写正确，禁止长句与乱码'],
  // 道具：允许咖啡豆/麻布这类场景道具，但不动产品本体
  [/不加道具，不改变件数与颜色/g, '可加场景道具烘托氛围，但不改变产品件数与颜色'],
  [/不加道具/g, '可加场景道具烘托氛围'],
];

export function rewriteTemuPromptForPoster(prompt: string): string {
  const sizeShot = isSizeShotPrompt(prompt);
  let text = String(prompt ?? '');
  for (const [pattern, replacement] of POSTER_PROMPT_REWRITES) {
    text = text.replace(pattern, replacement);
  }
  // 尺寸图保持 1:1（模板 ratio 就是 1:1）；其余套图统一竖版 4:5
  if (!sizeShot) text = text.replace(/主图\s*1:1/g, '主图 4:5');
  return text;
}

/**
 * 尺寸图的风格总纲头：场景沿用该风格，但版式让位给"程序叠加标注"。
 *
 * 尺寸图以前是纯白净底，和套图里其他暖调海报格格不入；现在也走同一套场景，
 * 区别只在：产品四周必须留干净留白给标注，且绝不让模型画数字/刻度/箭头。
 * 标注脚本已适配非白底（按居中区域定位产品），所以背景可以带场景。
 */
export const WARM_POSTER_TEMU_RULE_HEAD_SIZE = [
  '【电商尺寸图风格总纲·最高优先级：与前述任何「纯白背景 / 白底 / 无缝影棚 / 图生图非海报」要求冲突时，一律以本段为准】',
  '严禁纯白、白底、无缝白幕或影棚背景；背景按下述风格重绘为该风格的实景，即使参考图是白底商品图也不保留白色背景；',
  '这是尺寸图：产品正面完整居中、平视或俯拍，占画面 55%–65%，产品左侧与下方必须留出干净、无杂物、无高对比纹理的留白区（供程序叠加尺寸标注）；场景道具只能靠画面边缘或产品背后，不得压在留白区上；',
  '允许上部有 2–4 个英文单词的标题（如 SIZE GUIDE），可再放 1–2 张靠画面边缘的米白圆角信息卡（图标 + 2–3 个英文单词标签）；严禁生成任何数字、尺寸数值、刻度线、尺寸箭头、软尺、手指或参照物；',
  '严格保持产品本体形状、颜色、结构、配件与 Logo 位置不变，不生成原图不存在的品牌或认证标识；',
].join('');

/**
 * 判断是否为尺寸图（要叠加真实尺寸的那一张）。
 * 模板里的尺寸图分镜固定含「尺寸净底图 / 叠加长宽高」等字样。
 */
export function isSizeShotPrompt(prompt: string): boolean {
  const text = String(prompt ?? '');
  return (
    text.includes('尺寸净底图') ||
    text.includes('叠加长宽高') ||
    text.includes('长宽高数值由程序')
  );
}

/** 按产品主体生成完整 Temu 海报总纲（总纲头 + 自动匹配的风格块）。 */
export function buildWarmPosterTemuRule(prompt: string): string {
  const style = ECOM_POSTER_STYLE_BLOCKS[pickEcomPosterStyle(prompt)];
  const head = isSizeShotPrompt(prompt)
    ? WARM_POSTER_TEMU_RULE_HEAD_SIZE
    : WARM_POSTER_TEMU_RULE_HEAD;
  return `${head}${style}`;
}

// 兼容旧引用：默认风格总纲（wood-terracotta），新逻辑请用 buildWarmPosterTemuRule。
export const WARM_POSTER_TEMU_RULE = buildWarmPosterTemuRule('家具');

/**
 * 判断是否为需要注入海报标准的 Temu 图生图 prompt。
 * - Temu 总纲标记来自 WHITE_BG_RULE，是 Temu 图生图的稳定特征；
 * - 尺寸图同样注入（场景统一、标注由程序叠加），只是换成尺寸图版式头的变体。
 */
export function shouldApplyWarmPoster(prompt: string): boolean {
  const text = String(prompt ?? '');
  // 1688 七槽套图自带风格前缀与镜头指令，不能再叠暖调海报总纲
  if (is1688SuitePrompt(text)) return false;
  // Temu 图生图的稳定特征：类目总纲标记 / 兜底总纲话术 / 分镜固定开头
  const isTemu =
    text.includes('【Temu风格总纲】') ||
    text.includes('Temu') ||
    text.includes('基于参考产品图生成') ||
    text.includes('白底商品图，保留商品真实外观') ||
    text.includes('保留商品外观、颜色、材质和结构') ||
    text.includes('尺寸净底图');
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
  const is1688Suite = is1688SuitePrompt(basePrompt);
  // warmEcomPoster 为「自动选风格」：按产品主体从三套风格块中匹配
  const resolvedStyle = is1688Suite
    ? ''
    : payload.styleKey === 'custom'
      ? payload.customStyle?.trim()
      : payload.styleKey === 'warmEcomPoster'
        ? ECOM_POSTER_STYLE_BLOCKS[pickEcomPosterStyle(basePrompt)]
        : preset?.prompt;
  // 1688 七槽套图：去掉内部槽位标记，只补商品保真/白底分流总纲；
  // 其余 Temu 分镜沿用原来的「改写 + 暖调海报总纲」路径。
  const finalPrompt = is1688Suite
    ? `${strip1688Marker(basePrompt)}\n\n${build1688SuiteRule(basePrompt)}`
    : shouldApplyWarmPoster(basePrompt)
      ? `${rewriteTemuPromptForPoster(basePrompt)}\n\n${buildWarmPosterTemuRule(basePrompt)}`
      : basePrompt;
  return [
    payload.defaultRequirement?.trim(),
    finalPrompt,
    resolvedStyle ? `画面风格：${resolvedStyle}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
