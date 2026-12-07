/**
 * 旧版 6 张 Temu 轮播预设（封面→场景→细节→卖点→多角度→尺寸）。
 *
 * 新模板请用 `temu-1688-suite-presets.ts` 的七槽套图；本文件只保留
 * `ensureSixCarouselPrompts`，给数据库里已有的 6 张老模板补齐尾部，避免读取时
 * 把用户自定义提示词覆盖掉。
 *
 * 思路来自公开的电商出图工作流（gpt-image-2-ecommerce-skill、
 * zfoong/Here-are-the-N-prompts-that 的 20 条商品摄影提示词）：
 * 1. 先锁商品事实（外形/比例/颜色/材质/标签位置/配件数量），只允许改背景、布光、角度、构图；
 * 2. 一张图只承担一个销售任务，六张各管一件事：封面→场景→细节→卖点→多角度→尺寸；
 * 3. 不给模型编造数字、认证、中文大字和 logo 的机会（这类内容渲染出来必乱码，Temu 也不建议）。
 *
 * 模板里每条提示词都会再拼上模板本身的 imagePrompt（白底/光线约束），
 * 所以这里只写「这张图要干什么」，不重复整段保真锁。
 */

export interface CarouselPrompt {
  ratio: string;
  prompt: string;
  /** 这一张叫什么（封面图/场景图…）：前端页签与生图进度都靠它区分 */
  name?: string;
}

/** 商品保真锁：六张图共用的事实约束，避免模型把商品重新设计一遍 */
export const PRODUCT_FIDELITY_LOCK =
  '以参考图中的商品为唯一事实：外形、轮廓、长宽比例、真实颜色、材质质感、标签与 Logo 位置、结构开口与配件数量全部保持不变；不得重新设计商品，不得添加参考图里不存在的配件、文字、认证或装饰；只允许改变背景、布光、拍摄角度与构图。';

/**
 * 生成一套 6 张的提示词。
 * @param category 中文品类名，用于把「该商品」换成具体品类词，模型更容易给对形态
 */
export function buildTemuCarouselPrompts(category?: string): CarouselPrompt[] {
  const name = String(category ?? '').trim().slice(0, 30) || '该商品';
  return [
    {
      ratio: '1:1',
      name: '封面图',
      prompt: `基于参考产品图生成 Temu 白底主图：产品主体放大、完整露出并居中占画面 85%-90%，不裁切、不拍小；纯白无缝背景 RGB(255,255,255)，清除瑕疵与指纹灰尘、边缘清晰锐利，画面简洁明亮、手机端一眼看懂，产品是唯一焦点，四周留白便于后期排版；严格保持产品形状、颜色、结构、比例、Logo 与配件数量不变，不生成文字、水印、Logo、边框与价格标签。`,
    },
    {
      ratio: '1:1',
      name: '场景图',
      prompt: `基于参考产品图生成真实使用场景图：把产品放进${name}的使用环境，产品主体放大、完整露出且是唯一主角，占画面 65% 以上、不刻画人物面部与手部细节；产品与场景光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合不留痕迹，背景干净不抢产品，留信息区便于排版、手机端一眼看懂；保持产品本体形状颜色结构不变，不加第三方品牌。`,
    },
    {
      ratio: '1:1',
      name: '细节图',
      prompt: `基于参考产品图做细节特写：镜头推进，只放大参考图中真实可见的纹理、缝线、接口或卡扣，画面清楚、边缘清晰锐利、背景干净；不虚构参考图里看不到的结构，不出现文字水印，不改变颜色与材质。`,
    },
    {
      ratio: '1:1',
      name: '卖点图',
      prompt: `基于参考产品图生成卖点图：只表达 1 个卖点（容量/收纳/便携/使用场景，按商品选最贴合的一个），用产品放大展示配合使用动作说明；背景干净、信息区域明确、手机端一眼看懂，标注区留白由程序叠加文字，不写数字、不夸大功效。`,
    },
    {
      ratio: '1:1',
      name: '多角度图',
      prompt: `基于参考产品图生成多角度图：正面、侧面、背面同框，产品主体完整露出，三个视角的形状、颜色、比例、Logo 位置与部件数量一致，背景干净统一、光线一致；不改变产品结构与数量。`,
    },
    {
      ratio: '1:1',
      name: '尺寸图',
      prompt: `基于参考产品图生成尺寸净底图：产品正面完整居中、平视或俯拍，纯白无缝背景 RGB(255,255,255)、无投影无阴影、主体约占画面 60%-65%、四周留白充足，留白供后期程序叠加长宽高标注；产品清楚、背景干净、信息区明确；不生成任何数字、刻度、箭头、文字或参照物，保持产品本体不变，长宽高数值由程序按 SKU 真实尺寸叠加。`,
    },
  ];
}

/**
 * 把模板里已有的提示词补齐到 6 条。
 *
 * 只在不足 6 条时补尾部缺失的那几张，不改写、不重命名已有条目：
 * 早期 AI 生成的老模板只有 3 条（白底/场景/细节），补上卖点、多角度、尺寸正好凑成一套。
 */
export function ensureSixCarouselPrompts(existing: CarouselPrompt[] | null | undefined, category?: string): CarouselPrompt[] {
  const current = (Array.isArray(existing) ? existing : [])
    .map((item) => ({ ratio: String(item?.ratio ?? '1:1'), prompt: String(item?.prompt ?? '').trim(), name: item?.name ? String(item.name) : undefined }))
    .filter((item) => item.prompt);
  const preset = buildTemuCarouselPrompts(category);
  if (current.length >= preset.length) return current;
  // 老模板没写名字的，按位置补上「封面图/场景图/细节图…」：页签有名字，补尾部也对得上
  const named = current.map((item, index) => (item.name ? item : { ...item, name: preset[index]?.name }));
  const takenNames = new Set(named.map((item) => item.name).filter(Boolean) as string[]);
  const missing = preset.filter((slot) => !takenNames.has(slot.name ?? ''));
  const need = preset.length - named.length;
  const appended = missing.slice(0, Math.max(need, 0));
  return [...named, ...appended.map((slot) => ({ ...slot }))];
}
