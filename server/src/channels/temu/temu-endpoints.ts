/**
 * Temu 接口方法名（写在 request body 的 type 里）。
 * 平台会按方法名升级版本（V2 / V3），升级时要回来改这里，不要在业务代码里散落字符串。
 */
export const TEMU_METHODS = {
  /** 用授权回调的 code 换 access_token */
  createAccessToken: 'bg.open.accesstoken.create',
  /** 订单列表，最轻量的连通性探测接口 */
  orderList: 'bg.order.list.v2.get',
  orderDetail: 'bg.order.detail.v2.get',
  orderShippingInfo: 'bg.order.shippinginfo.v2.get',
  /** 敏感接口：收货人明文地址，需单独权限并留审计 */
  orderDecryptShippingInfo: 'bg.order.decryptshippinginfo.get',
  orderCombinedShipmentList: 'bg.order.combinedshipment.list.get',
  orderCustomization: 'bg.order.customization.get',
  shipmentCreate: 'bg.logistics.shipment.create',
  shipmentConfirm: 'bg.logistics.shipment.confirm',
} as const;

export type TemuMethod = (typeof TEMU_METHODS)[keyof typeof TEMU_METHODS];
