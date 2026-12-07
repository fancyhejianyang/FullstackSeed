export const MIAOSHOU_BASE_URL = 'https://openapi-erp.91miaoshou.com';
export const MIAOSHOU_FULL = {
  publicList: '/open/v1/product/common_collect_box/common_collect_box/get_common_collect_box_list',
  publicDetail: '/open/v1/product/common_collect_box/common_collect_box/get_common_collect_box_detail',
  claimPublic: '/open/v1/product/common_collect_box/common_collect_box/claimed',
  /** 批量删除公共采集箱产品：commonCollectBoxDetailIds（≤200） */
  publicDelete: '/open/v1/product/common_collect_box/common_collect_box/batch_delete_common_collect_box_detail',
  shops: '/open/v1/product/shop/shop/get_shop_list',
  items: '/open/v1/product/collect_box/pddkj/collect_box/search_collect_box_detail_list',
  categories: '/open/v1/product/collect_box/pddkj/collect_box/get_category_tree_by_site',
  categoryRules: '/open/v1/product/collect_box/pddkj/collect_box/get_category_attribute_rules',
  itemOptions: '/open/v1/product/collect_box/pddkj/collect_box/get_item_options',
  /** 产地字典：国家 + 省份（省份取值为妙手自己的地区 ID，不是名称也不是行政区划码） */
  originOptions: '/open/v1/product/collect_box/pddkj/collect_box/get_country_short_name_and_name_map',
  create: '/open/v1/product/collect_box/pddkj/collect_box/create_collect_box_item',
  saveShop: '/open/v1/product/collect_box/pddkj/collect_box/save_shop_collect_item_info',
  saveSite: '/open/v1/product/collect_box/pddkj/collect_box/save_site_collect_item_info',
  publish: '/open/v1/product/collect_box/pddkj/move_collect/save_move_collect_task',
  publishRecords: '/open/v1/product/collect_box/pddkj/move_collect/search_move_collect_list',
  imageUpload: '/open/v1/product/picture/picture_space/upload_picture_link',
  /** 批量删除 Temu 全托采集箱产品：detailIds（≤200） */
  deleteItems: '/open/v1/product/collect_box/pddkj/collect_box/delete_collect_box_detail',
} as const;
