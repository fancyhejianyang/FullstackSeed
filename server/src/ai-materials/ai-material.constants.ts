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
  return [
    payload.defaultRequirement?.trim(),
    payload.prompt.trim(),
    style ? `画面风格：${style}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
