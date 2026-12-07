/**
 * 妙手采集箱行数据的纯函数工具。
 *
 * 拆自 `ProductWorkbench.vue`：列表组件、工作台和写入逻辑都要用同一套
 * ID / 店铺 / 发布结果的处理口径，放一起避免各处各写一份。
 */
import type { MiaoshouFullItem } from '@/api/sourcing';
import type { WorkRow } from '../types';

export type ShopSummary = { shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string };

/** 后端统一包了一层 data，有的接口是一层，有的是两层，这里都兼容。 */
export function unwrapData(response: any): any {
  return response?.data?.data ?? response?.data ?? response;
}

export function itemId(row: MiaoshouFullItem): number {
  return Number(row.commonCollectBoxDetailId ?? row.detailId ?? row.collectBoxDetailId ?? row.id ?? 0) || 0;
}

/**
 * 同一个采集箱商品可能同时挂在多个店铺下（commonCollectBoxDetailId 相同），列表 key 要带上明细 ID。
 *
 * 注意这里**必须**和列表行（`fromMiaoshou` 生成的 `WorkRow.key`）算出同一个字符串：
 * AI 结果与生成图是按这个 key 存在内存仓库里的，两处口径一旦不同，
 * 从列表点进编辑页就取不到结果——表现就是"换个商品再回来，之前的 AI 结果没了要重跑"。
 * 列表行自己已经算好了 key（含 ali1688 的 `ali-<offerId>`），优先沿用。
 */
export function rowKey(row: MiaoshouFullItem | WorkRow): string {
  const work = row as WorkRow;
  if (work && typeof work.key === 'string' && work.key) return work.key;
  return `${itemId(row as MiaoshouFullItem)}-${String((row as MiaoshouFullItem).collectBoxDetailId ?? (row as MiaoshouFullItem).detailId ?? '')}`;
}

/** 发布接口要的是全托采集箱明细 ID（collectBoxDetailId），不是公共箱 ID。 */
export function boxDetailId(row: MiaoshouFullItem | null): number {
  return Number(row?.collectBoxDetailId ?? row?.detailId ?? 0) || 0;
}

export function shopName(shops: ShopSummary[], shopId: number): string {
  const hit = shops.find((shop) => shop.shopId === shopId);
  return hit?.platformShopName || hit?.shopNick || String(shopId);
}

/** 发布必须传"该商品已认领的店铺"，否则妙手会报"没有需要发布的数据"。 */
export function rowShopIds(row: MiaoshouFullItem | null, fallbackShopId?: number): number[] {
  const list = row?.collectBoxDetailShopList ?? [];
  const ids = list.map((item) => Number(item?.shopId)).filter((id) => Number.isFinite(id) && id > 0);
  if (ids.length) return ids;
  return fallbackShopId ? [fallbackShopId] : [];
}

export function rowShopLabel(shops: ShopSummary[], row: MiaoshouFullItem, fallbackShopId?: number): string {
  return rowShopIds(row, fallbackShopId).map((id) => shopName(shops, id)).join('、');
}

/** 取发布结果：后端统一包了一层 data，这里两种形态都兼容。 */
export function unwrapPublish(response: any) {
  return (response?.data ?? response) as { list?: Array<Record<string, any>>; published?: number; failed?: number; pending?: number };
}
