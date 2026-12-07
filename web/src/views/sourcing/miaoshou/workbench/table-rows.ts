/**
 * 商品处理台行数据的归一化与展示工具。
 *
 * 拆自 `ProductTable.vue`。妙手采集箱和 1688 采集库的字段口径完全不同，
 * 都要折成统一的 `WorkRow` 才能进同一张表、跑同一条 AI 队列。
 */
import type { WorkRow } from '../types';

export function shopName(
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string }>,
  id: number,
): string {
  const hit = shops.find((shop) => Number(shop.shopId) === Number(id));
  return hit?.platformShopName || hit?.shopNick || String(id);
}

export function timeText(value: number): string {
  if (!value) return '—';
  const date = new Date(value);
  const pad = (input: number) => String(input).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 秒级时间戳 ×1000；字符串时间统一按本地时区解析。 */
export function parseTime(value: unknown): number {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const text = String(value ?? '').trim().replace(' ', 'T');
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 妙手采集箱行 → 统一行结构 */
export function fromMiaoshou(item: Record<string, any>): WorkRow {
  const itemId = Number(item.commonCollectBoxDetailId ?? item.detailId ?? item.collectBoxDetailId ?? item.id ?? 0) || 0;
  const boxId = Number(item.collectBoxDetailId ?? item.detailId ?? 0) || 0;
  const images = Array.isArray(item.imgUrls) && item.imgUrls.length
    ? (item.imgUrls as string[]).filter(Boolean)
    : (item.thumbnail ? [String(item.thumbnail)] : []);
  const shopIds = (Array.isArray(item.collectBoxDetailShopList) ? item.collectBoxDetailShopList : [])
    .map((shop: any) => Number(shop?.shopId))
    .filter((id: number) => Number.isFinite(id) && id > 0);
  return {
    key: `${itemId}-${boxId}`,
    kind: 'miaoshou',
    id: boxId || itemId,
    title: String(item.title ?? `商品 ${itemId}`),
    images,
    shopIds,
    updatedAt: parseTime(item.gmtCreate ?? item.updateTime ?? item.updateAt ?? item.createdAt),
    raw: item,
    payload: null,
  };
}

/**
 * 不能当商品图的地址：15×8 占位图、svg 图标，以及页面自带的 UI 资源。
 *
 * 后三类（tfs 图标、gw 网关图、宽扁广告条）是详情页整页扫图时混进来的，
 * 宽度往往比商品图还大，不挡掉就会在列表里显示成一条横幅。
 * 前端也挡一层，老记录里已经存进去的装饰图同样不会显示。
 */
export function isPlaceholderImage(url: string): boolean {
  if (!url) return true;
  if (/\.svg(\?|#|$)/i.test(url)) return true;
  if (/\/tfs\//i.test(url)) return true;
  if (/^https?:\/\/gw\.alicdn\.com\//i.test(url)) return true;
  const tps = url.match(/tps-(\d+)-(\d+)/i);
  if (!tps) return false;
  const width = Number(tps[1]);
  const height = Number(tps[2]);
  if (width < 120 || height < 120) return true;
  if (width <= 256 && height <= 256) return true; // 小图标 / 二维码
  return height / width < 0.5;                    // 宽扁广告条
}

const COMPANY_NAME = /(有限公司|有限责任公司|股份公司|工厂|厂|商行|经营部|贸易商|旗舰店|专营店)$/;

/** 插件偶尔把公司名当标题存下来，列表里也要修，不然用户一眼看不出这是什么商品 */
export function sourceTitle(item: { title?: string; offerId: string }, data: Record<string, any>): string {
  const tidy = (value: unknown) => String(value ?? '')
    .replace(/\s*[-_|]\s*(阿里巴巴|1688).*$/i, '')
    .replace(/^\s*【[^】]{1,20}】\s*/, '')
    .trim();
  const raw = tidy(item.title);
  const page = tidy(data?.raw?.pageTitle);
  if ((!raw || raw.length < 6 || COMPANY_NAME.test(raw)) && page) return page;
  return raw || `1688 商品 ${item.offerId}`;
}

/** 1688 采集库行 → 统一行结构（字段来自 ali1688_collected_products） */
export function fromSourcing(
  item: {
    id: number; offerId: string; title: string; imageUrl: string | null; detailUrl: string;
    productData?: Record<string, any>; collectedAt: string; source?: string;
  },
  options: { shopId?: number } = {},
): WorkRow {
  const data = (item.productData ?? {}) as Record<string, any>;
  const snapshot = (data.raw ?? {}) as Record<string, any>;
  const candidates: string[] = [];
  if (item.imageUrl) candidates.push(item.imageUrl);
  if (Array.isArray(data.imgUrls)) candidates.push(...data.imgUrls);
  if (Array.isArray(snapshot.imageUrls)) candidates.push(...snapshot.imageUrls);
  const images = [...new Set(candidates.filter((url) => typeof url === 'string' && !isPlaceholderImage(url)))];
  return {
    key: `ali-${item.offerId}`,
    kind: 'ali1688',
    id: Number(item.offerId) || 0,
    title: sourceTitle(item, data),
    images,
    // 1688 商品还没认领店铺，写入时用当前选择的店铺
    shopIds: options.shopId ? [options.shopId] : [],
    updatedAt: parseTime(item.collectedAt),
    raw: { ...item, productData: data },
    payload: data,
  };
}

export const PHASE_TEXT: Record<string, string> = {
  idle: '未处理', queued: '排队中', running: 'AI 处理中', ready: 'Temu 规格已生成', missing: '待补齐', failed: '处理失败', written: '已写入妙手',
};
export const PHASE_TYPE: Record<string, 'info' | 'primary' | 'success' | 'warning' | 'danger'> = {
  idle: 'info', queued: 'info', running: 'primary', ready: 'success', missing: 'warning', failed: 'danger', written: 'success',
};
