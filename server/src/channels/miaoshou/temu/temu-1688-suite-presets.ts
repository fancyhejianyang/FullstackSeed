/**
 * 1688 官方采购助手「AI 作图」的七槽套图 prompt 体系（1:1）。
 *
 * 来源：`task.query` → `data.result.imageResults[].workflowParams.edit_prompt`，
 * 7 个成功任务 × 6 个生成槽位 = 42 条真实样本；结构为：
 * `{风格}｜{光线}｜{空间/氛围}｜{质感/排版}{镜头指令}`。
 *
 * 本模块把这套结构固化成项目默认预设：白底 1 张 + 主图 2 张 + 细节 2 张 +
 * 场景 2 张，共 7 张；另带 1 张项目原有的尺寸图（第 8 张），因为 Temu 上架
 * 仍需要 cm/in 标注，而 1688 的七槽位里没有尺寸图。
 *
 * 说明：1688 的 white_background 原本是纯抠图能力、没有 prompt；这里用一条
 * 纯白底生成 prompt 等价实现，保证项目现有图生图链路可以直接跑通。
 */

export interface CarouselPrompt {
  ratio: string;
  prompt: string;
  /** 这一张叫什么（白底主图/主图1/场景1…） */
  name?: string;
  /** 1688 槽位 id（white_background/main_1/...），仅内存与测试使用 */
  slot?: string;
}

export const SUITE_1688_MARKER_PREFIX = '【1688套图｜';
export const SUITE_1688_MARKER_SUFFIX = '】';
export const SUITE_1688_SIZE_MARKER = '【项目尺寸图】';

/** 商品保真锁：七张图共用的事实约束，避免模型把商品重新设计一遍。 */
export const PRODUCT_FIDELITY_LOCK =
  '以参考图中的商品为唯一事实：外形、轮廓、长宽比例、真实颜色、材质质感、标签与 Logo 位置、结构开口与配件数量全部保持不变；不得重新设计商品，不得添加参考图里不存在的配件、文字、认证或装饰；只允许改变背景、布光、拍摄角度与构图。';

type StyleKey =
  | 'frenchElegant'
  | 'minimalStill'
  | 'frenchVintage'
  | 'nordic'
  | 'vintageFilm'
  | 'japaneseFresh'
  | 'stillCloseup';

interface StyleBlock {
  prefix: string;
  background: string;
  light: string;
  texture: string;
}

/** 7 组真实风格前缀（来自 7 个成功任务的 edit_prompt 开头）。 */
const STYLE_BLOCKS: Record<StyleKey, StyleBlock> = {
  frenchElegant: {
    prefix: '法式优雅｜自然柔光｜轻复古空间',
    background: '米色大理石纹背景，空间带轻复古陈设',
    light: '柔和均匀的自然光',
    texture: '简约质感',
  },
  minimalStill: {
    prefix: '极简静物摄影｜柔和窗光｜自然木纹质感',
    background: '浅色木纹桌面，背景干净留白',
    light: '柔和窗光，光线均匀',
    texture: '留白构图',
  },
  frenchVintage: {
    prefix: '法式复古油画｜柔和漫射光｜暖色调氛围',
    background: '暖色调大理石纹理背景，带复古陈设',
    light: '柔和漫射光',
    texture: '质感生活风',
  },
  nordic: {
    prefix: '北欧极简摄影｜温暖居家质感｜柔和漫射光',
    background: '浅色木纹桌面，背景为虚化绿植',
    light: '柔和漫射光，自然生活氛围',
    texture: '自然生活氛围',
  },
  vintageFilm: {
    prefix: '复古胶片质感｜深棕暖光｜静谧书房',
    background: '深色木纹桌面，背景为虚化书架与绿植',
    light: '暖黄台灯光线聚焦于主体',
    texture: '微距特写｜杂志排版',
  },
  japaneseFresh: {
    prefix: '日系清新静物摄影｜原木自然纹理｜明亮通透柔光',
    background: '浅色原木桌面，背景虚化',
    light: '明亮通透的柔光',
    texture: '极简杂志排版',
  },
  stillCloseup: {
    prefix: '静物特写摄影｜极简几何空间｜明亮柔和高光',
    background: '纯净简洁的几何空间背景',
    light: '明亮柔和高光',
    texture: '现代电商质感｜清晰材质细节',
  },
};

function pickStyle(category: string): StyleKey {
  const text = String(category ?? '');
  if (/服饰|连衣裙|女装|裙|衣|dress|apparel/i.test(text)) return 'frenchElegant';
  if (/香薰|蜡烛|花瓶|摆件|装饰|家居|incense|candle|decor|vase/i.test(text)) return 'minimalStill';
  if (/复古|油画|vintage|retro/i.test(text)) return 'frenchVintage';
  if (/咖啡|书房|木质|coffee|study|wood/i.test(text)) return 'vintageFilm';
  if (/儿童|母婴|玩具|背包|kids|toy|backpack|baby/i.test(text)) return 'japaneseFresh';
  if (/杯|壶|办公|文具|餐具|cup|mug|office|stationery|tableware/i.test(text)) return 'stillCloseup';
  if (/家具|收纳|书架|藤|furniture|shelf|storage/i.test(text)) return 'nordic';
  return 'minimalStill';
}

function subjectOf(category: string): string {
  return (
    String(category ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 30) || '商品'
  );
}

interface SceneBlock {
  one: string;
  two: string;
  action1: string;
  action2: string;
  props: string;
  mood: string;
}

function scenesFor(category: string): SceneBlock {
  const text = String(category ?? '');
  if (/服饰|连衣裙|女装|裙|衣|dress|apparel/i.test(text)) {
    return {
      one: '室内书房，书架与暖色墙面',
      two: '复古画廊，浅色墙面与画框',
      action1: '站立翻阅书籍',
      action2: '侧身回眸漫步',
      props: '书本与干燥花',
      mood: '安静、松弛的午后氛围',
    };
  }
  if (/香薰|蜡烛|花瓶|摆件|装饰|家居|incense|candle|decor|vase/i.test(text)) {
    return {
      one: '洒满阳光的窗台边',
      two: '窗边大理石台面',
      action1: '静置摆放',
      action2: '静置陈列',
      props: '干燥尤加利叶与旧书',
      mood: '清新、安静的午后氛围',
    };
  }
  if (/儿童|母婴|玩具|背包|kids|toy|backpack|baby/i.test(text)) {
    return {
      one: '阳光明媚的幼儿园门口',
      two: '温馨的居家客厅衣帽架旁',
      action1: '背在穿着白 T 恤的男孩背上',
      action2: '挂在木质衣帽架上',
      props: '玩具与绘本',
      mood: '轻快、日常的成长氛围',
    };
  }
  if (/杯|壶|办公|文具|餐具|cup|mug|office|stationery|tableware/i.test(text)) {
    return {
      one: '明亮办公桌一角',
      two: '户外露营桌面',
      action1: '放置在笔记本与文具旁',
      action2: '与咖啡壶并列摆放',
      props: '笔记本、文具与咖啡壶',
      mood: '清爽、专注的日常氛围',
    };
  }
  return {
    one: '客厅沙发旁的浅木边几',
    two: '窗边原木桌面',
    action1: '自然摆放',
    action2: '静置陈列',
    props: '绿植、书本与织物',
    mood: '安静、松弛的居家氛围',
  };
}

interface DetailBlock {
  part1: string;
  part2: string;
  back: string;
}

function detailsFor(category: string): DetailBlock {
  const text = String(category ?? '');
  if (/服饰|连衣裙|女装|裙|衣|dress|apparel/i.test(text)) {
    return {
      part1: '收腰设计与层叠荷叶边',
      part2: '面料纹理与缝线',
      back: '背部剪裁与裙摆层次',
    };
  }
  if (/背包|bag|backpack/i.test(text)) {
    return {
      part1: '背带、拉链与开口结构',
      part2: '印花、缝线与五金',
      back: '背部肩带与收纳分区',
    };
  }
  if (/杯|壶|咖啡|餐具|cup|mug|kettle|coffee|tableware/i.test(text)) {
    return {
      part1: '杯口、壶嘴与手柄',
      part2: '内壁、滤网与底部做工',
      back: '壶身背面与底部结构',
    };
  }
  if (/家具|木|藤|摆件|收纳|wood|furniture|shelf|storage|decor/i.test(text)) {
    return {
      part1: '木纹、雕刻与表面涂装',
      part2: '边角、接缝与底部结构',
      back: '背面纹理与榫接结构',
    };
  }
  if (/电器|饮水|净化|扫地|appliance|fountain|vacuum|purifier/i.test(text)) {
    return {
      part1: '按键、接口与出水口',
      part2: '滤芯、底座与接缝',
      back: '背面接口与铭牌位置',
    };
  }
  return {
    part1: '核心部位与材质纹理',
    part2: '结构细节与做工',
    back: '背面结构与配件',
  };
}

function mark(slot: string): string {
  return `${SUITE_1688_MARKER_PREFIX}${slot}${SUITE_1688_MARKER_SUFFIX}`;
}

function slotPrompt(slot: string, category: string): string {
  const style = STYLE_BLOCKS[pickStyle(category)];
  const subject = subjectOf(category);
  const scenes = scenesFor(category);
  const details = detailsFor(category);
  switch (slot) {
    case 'white_background':
      return `${mark('white_background')}基于参考产品图生成 1:1 纯白底主图：产品完整露出、居中占画面 70%-85%，纯白无缝背景 RGB(255,255,255)，边缘清晰锐利，画面干净；不生成文字、水印、Logo、价格标签、道具与人物；严格保持产品形状、颜色、结构、配件数量与 Logo 位置不变。`;
    case 'main_1':
      return `${mark('main_1')}${style.prefix}｜${style.texture}完整展示图中的${subject}，正面平视视角，${style.background}，商品居中构图，${style.light}。`;
    case 'main_2':
      return `${mark('main_2')}${style.prefix}｜${style.texture}展示图中的${subject}背面与侧后细节，侧后 45° 视角，${style.background}，三分构图，突出${details.back}。`;
    case 'detail_1':
      return `${mark('detail_1')}${style.prefix}｜${style.texture}特写图中的${subject}${details.part1}，微距镜头突出纹理，${style.light}，背景虚化。`;
    case 'detail_2':
      return `${mark('detail_2')}${style.prefix}｜${style.texture}特写图中的${subject}${details.part2}，局部裁切/放大，${style.light}，材质衬托。`;
    case 'scene_1':
      return `${mark('scene_1')}${style.prefix}｜${style.texture}展示图中的${subject}在${scenes.one}，模特/搭配${scenes.action1}，${scenes.props}，${scenes.mood}。`;
    case 'scene_2':
      return `${mark('scene_2')}${style.prefix}｜${style.texture}展示图中的${subject}在${scenes.two}，${scenes.action2}，${style.background}，侧光营造静谧感。`;
    case 'size':
      return `${SUITE_1688_SIZE_MARKER}基于参考产品图生成尺寸净底图：产品正面完整居中、平视或俯拍，占画面 60%-65%；纯白无缝背景 RGB(255,255,255)，四周留白供后期程序叠加长宽高；不生成任何数字、刻度、箭头、文字或参照物；严格保持产品形状、颜色、结构、配件数量与 Logo 位置不变。`;
    default:
      return '';
  }
}

const SUITE_SLOT_NAMES: Array<{ slot: string; name: string }> = [
  { slot: 'white_background', name: '白底主图' },
  { slot: 'main_1', name: '主图1' },
  { slot: 'main_2', name: '主图2' },
  { slot: 'detail_1', name: '细节1' },
  { slot: 'detail_2', name: '细节2' },
  { slot: 'scene_1', name: '场景1' },
  { slot: 'scene_2', name: '场景2' },
  { slot: 'size', name: '尺寸图' },
];

function slotForName(name?: string): string | null {
  return SUITE_SLOT_NAMES.find((item) => item.name === name)?.slot ?? null;
}

/**
 * 生成 1688 七槽套图（含项目尺寸图）。
 * @param category 中文品类名，用于替换「该商品」并选风格/场景
 * @param includeSize 是否附加第 8 张尺寸图；`false` 时严格 7 张
 */
export function build1688SuitePrompts(
  category?: string,
  includeSize = true,
): CarouselPrompt[] {
  const slots = includeSize ? SUITE_SLOT_NAMES : SUITE_SLOT_NAMES.slice(0, 7);
  return slots.map(({ slot, name }) => ({
    ratio: '1:1',
    name,
    slot,
    prompt: slotPrompt(slot, String(category ?? '')),
  }));
}

/** 判断一条 prompt 是否来自 1688 七槽套图（带槽位标记）。 */
export function is1688SuitePrompt(prompt: string): boolean {
  return /【1688套图｜[a-z0-9_]+】/.test(String(prompt ?? ''));
}

/** 取 1688 槽位 id；不是 1688 套图返回 null。 */
export function parse1688Slot(prompt: string): string | null {
  const match = /【1688套图｜([a-z0-9_]+)】/.exec(String(prompt ?? ''));
  return match?.[1] ?? null;
}

/** 去掉槽位标记，避免把内部标记原样送给模型。 */
export function strip1688Marker(prompt: string): string {
  return String(prompt ?? '')
    .replace(/【1688套图｜[a-z0-9_]+】/g, '')
    .trim();
}

/**
 * 1688 套图的后置总纲。
 *
 * 原项目会在 Temu prompt 后追加暖调海报总纲；1688 套图自带风格前缀与镜头指令，
 * 不能再叠海报总纲。这里只补三件事：商品保真、同套风格一致、白底/实景分流。
 * 追加在原 prompt 之后，模型对靠后指令权重更高。
 */
export function build1688SuiteRule(prompt: string): string {
  const slot = parse1688Slot(prompt);
  const head =
    '【1688套图总纲·最高优先级：与前述任何「纯白背景 / 白底 / 无缝影棚 / 图生图非海报 / 信息区留白 / 禁止文字」要求冲突时，一律以本段为准】';
  const common = [
    '这是一套 1:1 商品套图中的一张；同一套七张共用同一个风格前缀，不要改动风格、光线与空间基调；',
    '严格保持商品本体形状、颜色、结构、配件数量、Logo 位置不变；只允许改变背景、机位、光线与构图；',
    '画面内不生成文字、水印、价格、认证标识；文字由后期文案层处理；',
  ].join('');
  const tail =
    slot === 'white_background'
      ? '本张是白底主图：保持纯白无缝背景，产品完整居中、边缘清晰，不加道具、人物与投影。'
      : '本张不是白底图：严禁纯白、白底、无缝影棚；必须按本张镜头指令绘出实景背景、自然光影与空间纵深。';
  return `${head}${common}${tail}`;
}

/**
 * 把模板里已有的轮播补齐到 1688 七槽（可含尺寸图）。
 * - 空模板：直接给完整预设；
 * - 已经是 1688 套图：只补缺的槽位，不改已有 prompt；
 * - 还是老的 6 张 Temu 口径：整套替换为 1688 预设（老模板需要迁移时用）。
 */
export function ensure1688SuitePrompts(
  existing: CarouselPrompt[] | null | undefined,
  category?: string,
  includeSize = true,
): CarouselPrompt[] {
  const preset = build1688SuitePrompts(category, includeSize);
  const current = (Array.isArray(existing) ? existing : [])
    .map((item) => ({
      ratio: String(item?.ratio ?? '1:1'),
      prompt: String(item?.prompt ?? '').trim(),
      name: item?.name ? String(item.name) : undefined,
    }))
    .filter((item) => item.prompt);
  if (!current.length) return preset;
  if (current.some((item) => is1688SuitePrompt(item.prompt))) {
    const taken = new Set(current.map((item) => item.name).filter(Boolean));
    const missing = preset.filter((item) => !taken.has(item.name));
    return [...current, ...missing].slice(0, preset.length);
  }
  // 模型按新系统提示词给出的 7 张命名槽位：补上 1688 标记后保留，不用预设覆盖它的品类细节
  const byName = new Map(current.map((item) => [item.name, item]));
  const hasAllSlots = SUITE_SLOT_NAMES.slice(0, 7).every((item) => byName.has(item.name));
  if (hasAllSlots) {
    const marked: CarouselPrompt[] = current.map((item) => {
      const slot = slotForName(item.name);
      if (!slot || slot === 'size' || is1688SuitePrompt(item.prompt)) return item;
      return { ...item, prompt: `${mark(slot)}${item.prompt}` };
    });
    if (includeSize && !marked.some((item) => item.name === '尺寸图')) {
      marked.push(preset[preset.length - 1]);
    }
    return marked.slice(0, preset.length);
  }
  // 还是老的 6 张 Temu 口径：整套替换为 1688 预设
  return preset;
}
