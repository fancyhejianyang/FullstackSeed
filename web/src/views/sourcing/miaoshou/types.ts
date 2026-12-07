/** 价格模式：不设置 / 固定价 / 区间价 / 公式价。 */
export type PricingMode = 'none' | 'fixed' | 'range' | 'formula';

/**
 * 商品处理台的一行。妙手采集箱和 1688 采集库的字段完全不同，
 * 列表层统一收敛成这个形状，处理队列与写入流程就能共用一套逻辑。
 */
export type WorkRowKind = 'miaoshou' | 'ali1688';

export interface WorkRow {
  /** 行唯一键：妙手用 itemId-boxDetailId，1688 用 ali-offerId */
  key: string;
  kind: WorkRowKind;
  /** 妙手是全托箱明细 ID，1688 是 offerId */
  id: number;
  title: string;
  images: string[];
  /** 发布要用的店铺；1688 商品还没认领，取当前选择的店铺 */
  shopIds: number[];
  updatedAt: number;
  /** 原始行数据，进编辑页/查数据时用 */
  raw: Record<string, any>;
  /** 送 AI 的货源资料（1688 才有独立 payload，妙手行按需拉详情） */
  payload: Record<string, any> | null;
}

export interface PricingRule {
  mode: PricingMode;
  fixedPrice: number;
  minPrice: number;
  maxPrice: number;
  /** 公式价：利润（元） */
  profit: number;
  /** 公式价：头程（元） */
  headFee: number;
  /** 公式价：汇率（元） */
  exchangeRate: number;
  /** 公式价：系数 */
  coefficient: number;
}

/** 模板级默认包装尺寸重量：货源资料没有尺寸重量时兜底，全 0 表示不兜底。 */
export interface DefaultPackage {
  /** cm */
  length: number;
  /** cm */
  width: number;
  /** cm */
  height: number;
  /** g */
  weight: number;
}

export interface TemuTemplate {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  categoryPath: string;
  /** 类目单位，写入时一并带出 */
  unit: number;
  /** 类目生图比例，例如 1:1、3:4 */
  imageRatio: string;
  originCountry: string;
  originProvince: string;
  /** 标题提示词模板 */
  titleRule: string;
  /** 类目生图模板 */
  imagePrompt: string;
  /** 包装模板备注 */
  packageNote: string;
  /** 说明书模板：材质禁忌、合规提示等随商品一起给模型 */
  manualNote: string;
  /** 左侧模板分组 */
  groupName: string;
  /** 已绑定的常用类目，一个模板可挂多个叶子类目 */
  boundCategories: Array<{ cid: string; name: string; path?: string }>;
  /** 轮播图提示词，按第 1 张、第 2 张…顺序 */
  carouselPrompts: Array<{ ratio: string; prompt: string; /** 这一张叫什么（封面图/场景图…）：只用于模板里区分，写进妙手时用不到 */ name?: string }>;
  /** 匹配别名（中英同义词）：服务端写入并用于商品→模板判定，保存模板时要原样带回 */
  aliases: string[];
  /** 默认包装尺寸重量（cm / g），AI 与货源都没给出时兜底 */
  defaultPackage: DefaultPackage;
  pricing: PricingRule;
  /** 已勾选的官方属性 pid，用于在商品里优先展示 */
  selectedPids: number[];
  /** 属性默认取值：AI 判断不出来时按它补齐，并记进 defaultedFields */
  attributeDefaults: Array<{ pid: number; vid: number }>;
  updatedAt: number;
}

/** SKU 行直接映射妙手 siteCollectItemInfo.skuMap，字段保持宽松类型便于表格内联编辑。 */
export interface SkuRow {
  key: string;
  itemNum?: any;
  imgUrl?: any;
  price?: any;
  length?: any;
  width?: any;
  height?: any;
  weight?: any;
  netWeight?: any;
}

export interface OfficialAttributeRule {
  pid: number;
  name: string;
  required: boolean;
  valueType: string;
  chooseMaxNum?: number;
  values: Array<{ vid: number; name: string }>;
}

export interface CategoryRulePayload {
  productAttributeRules: OfficialAttributeRule[];
  saleAttributeRules: Array<{ name: string; parentSpecId: number; required?: boolean }>;
}

export type WriteStatus = 'success' | 'failed';

/** 写入后是否已经搬到店铺后台：none=只写入未发布，published=已发布成功，failed=发布失败待重试。 */
export type PublishStatus = 'none' | 'published' | 'failed';

export interface WriteRecord {
  id: string;
  /** 对应采集箱行的 key（itemId-boxDetailId），处理台据此判断"已写入" */
  itemKey?: string;
  title: string;
  cover?: string;
  at: number;
  status: WriteStatus;
  target: string;
  cid?: string;
  generatedImages: number;
  collectedImages: number;
  message?: string;
  /** 全托采集箱明细 ID，发布时用（对应 collectBoxDetailId） */
  detailId?: number | null;
  shopId?: number;
  publishStatus?: PublishStatus;
  publishMessage?: string;
  payload?: Record<string, unknown>;
}
