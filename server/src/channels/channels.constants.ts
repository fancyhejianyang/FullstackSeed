/**
 * 渠道层常量：渠道标识、站点区域、Temu 路由器地址。
 *
 * 设计原则：内部领域模型只认 channel + region，不泄漏具体渠道的字段名与域名。
 * 以后接入 SHEIN / TikTok 时，新增一个 adapter 目录即可，业务代码不动。
 */

/**
 * temu         — 卖家中心，管自己的店铺（订单、发货）
 * alibaba1688  — 货源平台，做选品采集（搜索、图搜、详情）
 *
 * 区别很重要：Temu 是「我的店」，凭据按店铺授权、必须落库；
 * 1688 是「别人的货」，凭据按应用配置、当前走环境变量，不落 channel_shops 表。
 */
export const CHANNEL_KEYS = ['temu', 'alibaba1688'] as const;
export type ChannelKey = (typeof CHANNEL_KEYS)[number];

export const CHANNEL_LABELS: Record<ChannelKey, string> = {
  temu: 'Temu 卖家中心',
  alibaba1688: '1688 货源',
};

/**
 * Temu 的生产路由器按店铺所在站点分为三套，不能写死一个域名：
 * 美国店走 US，欧盟店走 EU，墨西哥/日本等其他站点走 GLOBAL。
 */
export const CHANNEL_REGIONS = ['us', 'eu', 'global'] as const;
export type ChannelRegion = (typeof CHANNEL_REGIONS)[number];

export const CHANNEL_REGION_LABELS: Record<ChannelRegion, string> = {
  us: '美国站',
  eu: '欧区站（德/意/法/西/英）',
  global: '全球站（墨/日等）',
};

/** 所有接口都是 POST 到这一个路径，具体调用哪个接口由 body 里的 type 决定。 */
export const TEMU_ROUTER_PATH = '/openapi/router';

export const TEMU_HOSTS: Record<ChannelRegion, string> = {
  us: 'https://openapi-b-us.temu.com',
  eu: 'https://openapi-b-eu.temu.com',
  global: 'https://openapi-b-global.temu.com',
};

/** 店铺授权状态：pending 未授权 / authorized 已授权 / invalid 授权失效 / disabled 手动停用 */
export const SHOP_STATUSES = ['pending', 'authorized', 'invalid', 'disabled'] as const;
export type ShopStatus = (typeof SHOP_STATUSES)[number];

export const SHOP_STATUS_LABELS: Record<ShopStatus, string> = {
  pending: '待授权',
  authorized: '已授权',
  invalid: '授权失效',
  disabled: '已停用',
};

/**
 * Temu 的错误码里有一部分代表「授权/权限」问题，需要引导卖家重新授权，
 * 而不是重试。调用方据此把店铺标记为 invalid。
 */
export const TEMU_AUTH_ERROR_HINTS = [
  'access_token',
  'token',
  'permission',
  'permissions',
  'authorize',
  'authorization',
  'scope',
];

export function resolveTemuHost(region: ChannelRegion): string {
  return TEMU_HOSTS[region] ?? TEMU_HOSTS.us;
}
