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
    label: '暖调电商海报',
    prompt:
      '竖版4:5暖调居家电商产品海报：单一产品主体清晰居中或中下部、占据视觉焦点，背景为虚化的暖色家居场景；柔和自然窗光、柔和阴影、明亮不过曝、浅景深；暖色低饱和奶油质感（奶油白/米色/驼色打底，香槟金/琥珀金点缀），圆润无锐角造型，真实材质纹理与柔和反光；左上角预留标题区（深棕粗圆体配奶油白描边），下方配米白胶囊标签与琥珀金圆形线性图标；温馨居家、干净专业、可信赖的电商氛围。画面内所有文字用英文且拼写正确，标题与标签文案由用户提示词给出。',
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
 * 暖调电商海报（warm-ecom-poster skill）的生图标准。
 *
 * 用途：妙手/Temu 的图生图分镜 prompt 写死了「纯白背景、禁文字、图生图非海报」，
 * 与本项目的暖调海报风格冲突。这里在最终 prompt 前置一段标准，显式声明以后段为准，
 * 使所有 Temu 模板生成的图统一转为暖调居家电商海报，而模块名与模板数据都不用改。
 */
export const WARM_POSTER_TEMU_RULE = [
  '【暖调电商海报风格总纲·以本段为准，覆盖前述纯白背景/禁文字/图生图非海报等约束】',
  '按暖调居家电商产品海报标准生成：竖版 4:5 构图，产品为唯一主体、清晰居中或中下部并占据视觉焦点，背景为虚化的暖色家居场景（米色织物、木质家具、绿植）；',
  '柔和自然窗光、柔和阴影、明亮不过曝、浅景深；暖色低饱和奶油质感（奶油白/米色/驼色打底，香槟金/琥珀金点缀），圆润无锐角，真实材质纹理与柔和反光；',
  '左上角预留标题区（深棕色粗圆体配奶油白描边）与米白胶囊标签区（琥珀金圆形线性图标），信息区留白便于后期排版，画面内不强行生成文字以免乱码；',
  '温馨居家、干净专业、可信赖的电商氛围；',
  '严格保持产品本体形状、颜色、结构、配件与 Logo 位置不变，不生成原图不存在的品牌或认证标识。',
].join('');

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
  const style =
    payload.styleKey === 'custom'
      ? payload.customStyle?.trim()
      : preset?.prompt;
  const basePrompt = payload.prompt.trim();
  const finalPrompt = shouldApplyWarmPoster(basePrompt)
    ? `${WARM_POSTER_TEMU_RULE}\n${basePrompt}`
    : basePrompt;
  return [
    payload.defaultRequirement?.trim(),
    finalPrompt,
    style ? `画面风格：${style}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
