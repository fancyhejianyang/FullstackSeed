/**
 * 1688 七槽套图的前端兜底预设（1:1）。
 *
 * 服务端 `server/src/channels/miaoshou/temu/temu-1688-suite-presets.ts` 是权威来源；
 * 这里留一份是因为模板接口挂掉时前端走 localStorage 缓存 / 内置种子，不能退回旧 6 张。
 *
 * 槽位：白底主图 / 主图1 / 主图2 / 细节1 / 细节2 / 场景1 / 场景2 + 项目尺寸图。
 */

export interface CarouselPromptDraft {
  ratio: string;
  prompt: string;
  name?: string;
}

export const CAROUSEL_SLOT_NAMES = [
  '白底主图',
  '主图1',
  '主图2',
  '细节1',
  '细节2',
  '场景1',
  '场景2',
  '尺寸图',
];

function slotPrompt(slot: string, category: string): string {
  const name = String(category ?? '').trim().slice(0, 30) || '该商品';
  const mark = `【1688套图｜${slot}】`;
  const style = '极简静物摄影｜柔和窗光｜自然木纹质感';
  switch (slot) {
    case 'white_background':
      return `${mark}基于参考产品图生成 1:1 纯白底主图：产品完整露出、居中占画面 70%-85%，纯白无缝背景 RGB(255,255,255)，边缘清晰锐利，画面干净；不生成文字、水印、Logo、价格标签、道具与人物；严格保持产品形状、颜色、结构、配件数量与 Logo 位置不变。`;
    case 'main_1':
      return `${mark}${style}｜留白构图完整展示图中的${name}，正面平视视角，浅色木纹桌面，背景干净留白，商品居中构图，柔和窗光均匀照射。`;
    case 'main_2':
      return `${mark}${style}｜留白构图展示图中的${name}背面与侧后细节，侧后 45° 视角，浅色木纹桌面，三分构图，突出背面结构与配件。`;
    case 'detail_1':
      return `${mark}${style}｜微距特写特写图中的${name}核心部位与材质纹理，微距镜头突出纹理，柔和窗光，背景虚化。`;
    case 'detail_2':
      return `${mark}${style}｜微距特写特写图中的${name}结构细节与做工，局部裁切放大，柔和窗光，材质衬托。`;
    case 'scene_1':
      return `${mark}${style}｜生活场景展示图中的${name}在客厅沙发旁的浅木边几，模特/搭配自然摆放，绿植、书本与织物，安静松弛的居家氛围。`;
    case 'scene_2':
      return `${mark}${style}｜生活场景展示图中的${name}在窗边原木桌面，静置陈列，浅色木纹桌面，侧光营造静谧感。`;
    case 'size':
      return `【项目尺寸图】基于参考产品图生成尺寸净底图：产品正面完整居中、平视或俯拍，占画面 60%-65%；纯白无缝背景 RGB(255,255,255)，四周留白供后期程序叠加长宽高；不生成任何数字、刻度、箭头、文字或参照物；严格保持产品形状、颜色、结构、配件数量与 Logo 位置不变。`;
    default:
      return '';
  }
}

/** 1688 七槽 + 项目尺寸图（默认 8 张；要严格 7 张时取前 7 条）。 */
export function buildCarouselDrafts(category?: string): CarouselPromptDraft[] {
  return CAROUSEL_SLOT_NAMES.map((name) => ({
    ratio: '1:1',
    name,
    prompt: slotPrompt(
      name === '白底主图'
        ? 'white_background'
        : name === '主图1'
          ? 'main_1'
          : name === '主图2'
            ? 'main_2'
            : name === '细节1'
              ? 'detail_1'
              : name === '细节2'
                ? 'detail_2'
                : name === '场景1'
                  ? 'scene_1'
                  : name === '场景2'
                    ? 'scene_2'
                    : 'size',
      String(category ?? ''),
    ),
  }));
}

/** 判断一条 prompt 是否来自 1688 七槽套图。 */
export function is1688SuitePrompt(prompt?: string): boolean {
  return /【1688套图｜[a-z0-9_]+】/.test(String(prompt ?? ''));
}

/** 老 6 张 Temu 预设：只用于旧模板补齐，不参与新模板默认。 */
function buildLegacySixDrafts(category?: string): CarouselPromptDraft[] {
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

/** 旧模板不足 6 条时补齐尾部缺的那几张，已有条目原样保留。 */
export function ensureSixCarousels<T extends CarouselPromptDraft>(
  existing: T[] | null | undefined,
  category?: string,
): T[] {
  const current = (Array.isArray(existing) ? existing : []).filter((item) =>
    String(item?.prompt ?? '').trim(),
  );
  const preset = buildLegacySixDrafts(category) as unknown as T[];
  if (current.length >= preset.length) return current;
  const named = current.map((item, index) =>
    item?.name ? item : { ...item, name: preset[index]?.name },
  ) as T[];
  const takenNames = new Set(
    named.map((item) => item?.name).filter(Boolean) as string[],
  );
  const need = preset.length - named.length;
  const appended = preset
    .filter((slot) => !takenNames.has(String(slot?.name ?? '')))
    .slice(0, need);
  return [...named, ...appended];
}
