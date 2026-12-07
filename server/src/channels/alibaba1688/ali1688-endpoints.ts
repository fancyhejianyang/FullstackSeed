/**
 * 1688 跨境开放接口表（命名空间 com.alibaba.fenxiao.crossborder）。
 *
 * 这些接口不是"注册即可调用"的公共接口，必须在 1688 开放平台
 * 订购对应解决方案（跨境 ERP/独立站 SaaS、跨境分销、跨境代采之一）
 * 并完成企业资质审核后才会下发权限。未订购时网关返回「无权限调用」。
 *
 * 接口名集中在这里维护：平台调整版本（如 xxxV2）时只改这一处。
 */
export const ALI1688_APIS = {
  /** 按类目 ID 查多语言类目；传 categoryId=0 取一级类目，即"类目列表" */
  categoryGetById: 'category.translation.getById',
  /** 关键词搜索，最核心的选品入口 */
  keywordSearch: 'product.search.keywordQuery',
  /** 图搜：传入 imageId 或图片地址，返回同款/相似商品 */
  imageSearch: 'product.search.imageQuery',
  /** 商品详情，一次仅支持一个 offerId，不支持批量 */
  productDetail: 'product.search.queryProductDetail',
  /** 按商家（sellerOpenId）拉取该店铺在售商品，即"店铺搜索" */
  sellerOfferList: 'product.search.querySellerOfferList',
  /** 基于关键词的商品推荐（与关键词搜索不同，走推荐流） */
  offerRecommend: 'product.search.offerRecommend',
  /** 基于 offerId 的相关商品推荐 */
  relatedRecommend: 'product.related.recommend',
  /** 上传图片换 imageId；仅对 1688 站内图片可靠，外链图仍建议直接传 imageAddress */
  imageUpload: 'product.image.upload',
  /** 品池商品拉取（需要业务分配的 offerPoolId 与访问权限） */
  poolProductPull: 'pool.product.pull',
} as const;

export type Ali1688ApiName = (typeof ALI1688_APIS)[keyof typeof ALI1688_APIS];

/**
 * 能力矩阵：把「产品功能」和「平台是否真的提供接口」分开表达。
 *
 * 这是刻意设计——不要让前端以为九个功能都同样可靠。
 * status 的三种取值：
 * - supported   ：平台有专用接口，能力完整
 * - derived     ：平台无专用接口，由其他接口组合或本地枚举实现，能力打折
 * - unavailable ：平台确实不提供，需要换方案（第三方数据服务或人工）
 */
export const ALI1688_CAPABILITY_STATUSES = ['supported', 'derived', 'unavailable'] as const;
export type Ali1688CapabilityStatus = (typeof ALI1688_CAPABILITY_STATUSES)[number];

export interface Ali1688Capability {
  key: string;
  name: string;
  status: Ali1688CapabilityStatus;
  /** 实际调用的接口，derived / unavailable 时说明替代方案 */
  api?: Ali1688ApiName;
  /** 组合调用时涉及多个接口 */
  apis?: Ali1688ApiName[];
  note: string;
}

export const ALI1688_CAPABILITIES: Ali1688Capability[] = [
  {
    key: 'category.list',
    name: '类目列表',
    status: 'supported',
    api: ALI1688_APIS.categoryGetById,
    note: '传 categoryId=0 返回一级类目，传父类目 ID 返回子类目，可逐层展开成类目树',
  },
  {
    key: 'category.search',
    name: '类目搜索',
    status: 'derived',
    api: ALI1688_APIS.keywordSearch,
    note: '跨境包内没有「按关键词搜类目」的接口。实现方式是关键词搜商品、取结果里的类目聚合，或本地缓存整棵类目树后模糊匹配',
  },
  {
    key: 'product.detail',
    name: '商品详情',
    status: 'supported',
    api: ALI1688_APIS.productDetail,
    note: '单次仅支持一个 offerId，不支持批量；批量场景需在服务层做并发控制',
  },
  {
    key: 'product.search',
    name: '商品搜索',
    status: 'supported',
    api: ALI1688_APIS.keywordSearch,
    note: '支持关键词、类目、价格区间、排序、发货时效、认证工厂、一件代发等筛选',
  },
  {
    key: 'product.imageSearch',
    name: '商品图搜',
    status: 'supported',
    apis: [ALI1688_APIS.imageUpload, ALI1688_APIS.imageSearch],
    note: '两种方式：直接传 1688 站内图片地址（成功率最高），或先调图片上传换 imageId 再搜',
  },
  {
    key: 'product.keywordSearch',
    name: '关键词搜索',
    status: 'supported',
    api: ALI1688_APIS.keywordSearch,
    note: '与「商品搜索」同一接口；额外提供基于关键词的推荐流 offerRecommend',
  },
  {
    key: 'seller.search',
    name: '店铺搜索',
    status: 'supported',
    api: ALI1688_APIS.sellerOfferList,
    note: '按 sellerOpenId 拉该店铺商品。sellerOpenId 从商品详情里取，不是按店铺名模糊搜',
  },
  {
    key: 'product.review',
    name: '评论搜索',
    status: 'unavailable',
    note: '跨境解决方案没有开放评论/评价接口。要评论数据只能用第三方数据服务，或放弃该功能。注意：批量抓取评论违反平台协议，不建议做',
  },
  {
    key: 'site.list',
    name: '站点列表',
    status: 'derived',
    note: '没有「站点列表」接口。跨境接口通过 country 参数区分目标市场语言（en/ja/ko/ru/vi/es 等），站点清单由本地常量维护，以官方文档为准',
  },
];

/**
 * 跨境接口的 country / language 取值。
 *
 * 官方明确说明 **不支持 zh**——传 zh 会报错或返回异常。
 * 中文标题由 subject 字段返回，英文译文在 subjectTrans，所以中文场景也传 en。
 */
export const ALI1688_COUNTRIES = [
  { code: 'en', label: '英语（默认）', region: '全球' },
  { code: 'ja', label: '日语', region: '日本' },
  { code: 'ko', label: '韩语', region: '韩国' },
  { code: 'ru', label: '俄语', region: '俄罗斯' },
  { code: 'vi', label: '越南语', region: '越南' },
  { code: 'es', label: '西班牙语', region: '西语市场' },
  { code: 'pt', label: '葡萄牙语', region: '巴西/葡语市场' },
  { code: 'fr', label: '法语', region: '法国' },
  { code: 'de', label: '德语', region: '德国' },
  { code: 'th', label: '泰语', region: '泰国' },
  { code: 'ar', label: '阿拉伯语', region: '中东' },
] as const;

export type Ali1688CountryCode = (typeof ALI1688_COUNTRIES)[number]['code'];

export const ALI1688_DEFAULT_COUNTRY: Ali1688CountryCode = 'en';

/** 单页最大条数（官方限制 50），单次查询最多返回 2000 条 */
export const ALI1688_MAX_PAGE_SIZE = 50;
export const ALI1688_MAX_TOTAL = 2000;

/**
 * 关键词搜索支持的筛选条件。
 * 传多个时用英文逗号拼接，例如 `shipIn48Hours,certifiedFactory`。
 */
export const ALI1688_FILTERS = [
  { code: 'shipIn24Hours', label: '24 小时发货' },
  { code: 'shipIn48Hours', label: '48 小时发货' },
  { code: 'certifiedFactory', label: '认证工厂' },
  { code: 'isOnePsale', label: '支持一件代发' },
  { code: 'new7', label: '7 天上新' },
  { code: '1688Selection', label: '1688 严选' },
] as const;

/** 排序字段。注意：排序仅对当前页有效，跨页排序不可靠。 */
export const ALI1688_SORT_FIELDS = ['price', 'monthSold', 'rePurchaseRate'] as const;
export type Ali1688SortField = (typeof ALI1688_SORT_FIELDS)[number];
