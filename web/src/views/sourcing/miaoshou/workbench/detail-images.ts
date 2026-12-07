import { isPlaceholderImage } from './table-rows';

/**
 * 采集商品的全部图片。
 *
 * 妙手详情接口里图片分三处，之前只读了第一处，所以界面上"图片不全"：
 * - `imgUrls`：主图集（写入妙手用的就是这组，最多 8 张）；
 * - `notes`：详情描述 HTML，里面常放尺寸图、细节图、场景图（实测一条 8 图商品这里另有 7 张）；
 * - `colorMap`：每个颜色的图，AI 处理前「SKU 图」是空的就靠它。
 *
 * 这里统一抽出来：`all` 用于界面展示，`gallery` 保持原样用于写入与模型输入。
 */
const IMG_URL = /https?:\/\/[^\s"'<>\\]+?\.(?:jpe?g|png|webp|gif)(?:\?[^\s"'<>\\]*)?/gi;

function uniqueImages(list: unknown[]): string[] {
  return [
    ...new Set(
      list.filter((url): url is string => typeof url === 'string' && !!url && !isPlaceholderImage(url)),
    ),
  ];
}

export interface DetailImageGroups {
  /** 主图集：妙手 imgUrls（写入妙手与送模型用这组） */
  gallery: string[];
  /** 详情描述图：尺寸图 / 细节图 / 场景图 */
  description: string[];
  /** 颜色图：还没做 AI 处理时，SKU 图先用它 */
  colors: string[];
  /** 界面展示用的全部采集图（去重，主图在最前） */
  all: string[];
}

export function collectDetailImages(detail: Record<string, any> | null | undefined): DetailImageGroups {
  const source = detail ?? {};
  const gallery = uniqueImages(Array.isArray(source.imgUrls) ? source.imgUrls : []);

  const html = [source.notes, source.description, source.detailHtml]
    .filter((value) => typeof value === 'string')
    .join(' ');
  const description = uniqueImages(html.match(IMG_URL) ?? []);

  const colorMap = source.colorMap && typeof source.colorMap === 'object' ? (source.colorMap as Record<string, any>) : {};
  const colorList: unknown[] = [];
  for (const value of Object.values(colorMap)) {
    if (Array.isArray(value?.imgUrls)) colorList.push(...value.imgUrls);
    else if (Array.isArray(value)) colorList.push(...value);
  }
  const colors = uniqueImages(colorList);

  return {
    gallery,
    description,
    colors,
    // 主图在前：写入与模型输入都按这个顺序截断，不能把详情图排到主图前面
    all: [...new Set([...gallery, ...description, ...colors])],
  };
}
