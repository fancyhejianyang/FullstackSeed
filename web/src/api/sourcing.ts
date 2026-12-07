import request from '@/utils/request';

export interface MiaoshouApiResponse<T = unknown> { result?: string; code?: string; message?: string; data?: T }
export interface MiaoshouFullItem {
  detailId?: number;
  commonCollectBoxDetailId?: number | string;
  collectBoxDetailId?: number | string;
  title?: string;
  sourceItemId?: string;
  imgUrls?: string[];
  /** 该商品已认领的店铺；发布时必须传这里的 shopId */
  collectBoxDetailShopList?: Array<{ shopId?: number | string; site?: string }>;
  [key: string]: unknown;
}
export const getMiaoshouConnection = () => request.get<unknown, { configured: boolean }>('/channels/miaoshou/temu-full/connection');

/**
 * 妙手写入排队现状。
 *
 * 多人共用一套妙手凭证时写入是全局串行的（MIAOSHOU_MIN_INTERVAL_MS），
 * 前端用它显示「前面还有几个、约等几秒」，避免用户以为卡死反复点击。
 */
export interface MiaoshouQueueSnapshot {
  /** 排队间隔（ms）；0 表示没开排队 */
  intervalMs: number;
  /** 队列尾部时间戳；0 表示空闲 */
  nextAt: number;
  /** 现在提交一个请求要等多久（ms） */
  waitMs: number;
  /** 排在前面的请求数 */
  queueAhead: number;
  configured: boolean;
}
export const getMiaoshouQueue = () =>
  request.get<unknown, MiaoshouQueueSnapshot>('/channels/miaoshou/temu-full/queue', { silentError: true });
// 以下都是转调妙手外部接口，响应时间不可控，统一放宽到 60 秒（全局默认只有 15 秒）。
export const listMiaoshouPublicItems = (data: Record<string, unknown>) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/public-collect-box/list', data, { timeout: 60000 });
export const listMiaoshouFullBoxItems = (data: Record<string, unknown>) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/collect-box/list', data, { timeout: 60000 });

/** 批量删除公共采集箱产品（妙手 batch_delete_common_collect_box_detail，≤200 条） */
export const deleteMiaoshouPublicItems = (ids: number[]) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/public-collect-box/delete', { commonCollectBoxDetailIds: ids }, { timeout: 60000 });

/** 批量删除 Temu 全托采集箱产品（妙手 delete_collect_box_detail，≤200 条） */
export const deleteMiaoshouFullItems = (ids: number[]) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/collect-box/delete', { detailIds: ids }, { timeout: 60000 });
export const listMiaoshouShops = () => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/shops', { platform: 'pddkj', site: 'PDDKJ', pageNo: 1, pageSize: 100 }, { timeout: 60000 });
export const getMiaoshouPublicDetail = (data: { commonCollectBoxDetailId: number }) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/public-collect-box/detail', data, { timeout: 60000 });
/** 类目检索：服务端在妙手 4.5 万节点类目树里按名称或 cid 检索末级类目。 */
export const searchMiaoshouCategories = (data: { keyword: string; limit?: number }) => request.post<unknown, { total: number; list: Array<{ cid: string; name: string; path: string }> }>('/channels/miaoshou/temu-full/categories/search', data, { timeout: 60000 });
/** 类目官方属性规则：productAttributeRules 为官方属性枚举，saleAttributeRules 为销售属性。 */
export const getMiaoshouCategoryRules = (data: { cid: number; shopIds?: number[] }) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/category-rules', data, { timeout: 60000 });
export const transformMiaoshouProduct = (data: Record<string, unknown>) => request.post<unknown, Record<string, unknown>>('/channels/miaoshou/temu-full/ai/transform', data, { timeout: 300000 });

/** 商品 AI 转换结果快照：按行 key 存取，刷新/换标签页后仍能直接接着用 */
export interface MiaoshouProductResultSnapshot {
  result: Record<string, unknown> | null;
  images: string[];
  updatedAt: number;
  /** 快照版本：保存时带回，服务端据此判断期间是否被别人改过 */
  version: number;
  /** 最后写入人（用户名） */
  updatedBy: string;
}
/** 批量取结果；读不到（未处理/超期清理）不会出现在返回里 */
export const fetchMiaoshouProductResults = (keys: string[]) =>
  request.post<unknown, Record<string, MiaoshouProductResultSnapshot>>(
    '/channels/miaoshou/temu-full/product-results/batch',
    { keys },
    { silentError: true },
  );
/** 保存结果快照；只传 images 时只更新图片，不会清掉已有的转换结果 */
export const saveMiaoshouProductResult = (data: {
  key: string;
  result?: Record<string, unknown> | null;
  images?: string[];
  source?: string;
  /** 带上就是「乐观锁」：版本不一致服务端返回 409，不会静默覆盖别人的修改 */
  expectedVersion?: number;
}) =>
  request.post<
    unknown,
    { key: string; saved: boolean; deleted: boolean; version: number; updatedBy: string }
  >('/channels/miaoshou/temu-full/product-results', data, { silentError: true });
export const deleteMiaoshouProductResult = (key: string) =>
  request.delete<unknown, { key: string; deleted: boolean }>(
    `/channels/miaoshou/temu-full/product-results/${encodeURIComponent(key)}`,
    { silentError: true },
  );
export interface MiaoshouPublishResultItem {
  detailId: number;
  taskId?: string | null;
  shopId?: number | null;
  shopName?: string;
  title?: string;
  /** success / fail / unknown（任务已提交但妙手还没回写） */
  status: string;
  reason?: string | null;
  platformItemId?: string | null;
  itemEditUrl?: string | null;
  cid?: string | null;
  createdAt?: string | null;
}
export interface MiaoshouPublishResult {
  list: MiaoshouPublishResultItem[];
  published: number;
  failed: number;
  pending: number;
}
/** 写入采集箱：带 idempotencyKey 时后端保证同一次写入只建一条（重试不会重复建品） */
export const createMiaoshouFullItem = (data: Record<string, unknown>, options: { idempotencyKey?: string } = {}) =>
  request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/collect-box/create', data, {
    ...(options.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
  });
/**
 * 发布：detailIds 取全托采集箱行的 collectBoxDetailId（不是公共箱的 commonCollectBoxDetailId），
 * shopIds 必须是该商品已认领的店铺。发布是异步任务，接口会轮询发布记录再返回真实结果。
 */
export const publishMiaoshouFullItems = (
  data: { shopIds: number[]; detailIds: number[]; waitMs?: number },
  options: { idempotencyKey?: string } = {},
) =>
  request.post<unknown, MiaoshouApiResponse<MiaoshouPublishResult>>('/channels/miaoshou/temu-full/publish-wait', data, {
    timeout: 120000,
    ...(options.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
  });
export const listMiaoshouFullPublishRecords = (data: Record<string, unknown>) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/publish-records', data);
/** Temu 全托 AI 模板，存在服务端，换机或多人共用同一套。 */
export const listMiaoshouTemplates = () => request.get<unknown, { list: Array<Record<string, unknown>>; activeId: string }>('/channels/miaoshou/temu-full/templates', { params: { _t: Date.now() }, headers: { 'Cache-Control': 'no-cache' } });
export const saveMiaoshouTemplates = (data: { templates: Array<Record<string, unknown>>; activeId?: string }) => request.put<unknown, { list: Array<Record<string, unknown>>; activeId: string }>('/channels/miaoshou/temu-full/templates', data);
export const activateMiaoshouTemplate = (id: string) => request.post<unknown, { list: Array<Record<string, unknown>>; activeId: string }>(`/channels/miaoshou/temu-full/templates/${encodeURIComponent(id)}/activate`);
export const removeMiaoshouTemplate = (id: string) => request.delete<unknown, { list: Array<Record<string, unknown>>; activeId: string }>(`/channels/miaoshou/temu-full/templates/${encodeURIComponent(id)}`);

/** 商品资料 → 模板匹配结果：templateId 为空表示没有足够接近的模板。 */
export interface MiaoshouTemplateMatch {
  key: string;
  templateId: string;
  templateName: string;
  /** 0–1 */
  confidence: number;
  reason: string;
  source: 'keyword' | 'ai' | 'none';
  /** 弱命中时的参考模板，只用于提示，不能当匹配结果去固定类目 */
  suggestedTemplateId?: string;
  suggestedTemplateName?: string;
}
export interface MiaoshouTemplateMatchInput {
  key: string;
  title?: string;
  cateList?: string[];
  attrs?: Array<{ name?: string; value?: string }>;
  notes?: string;
}
/** 自动匹配模板：中文关键词命中即时返回，命不中的交给服务端模型批量判定。 */
export const matchMiaoshouTemplates = (data: {
  aiConfigId?: number;
  useAi?: boolean;
  items: MiaoshouTemplateMatchInput[];
}) => request.post<unknown, { matches: MiaoshouTemplateMatch[]; usedAi: boolean }>('/channels/miaoshou/temu-full/templates/match', data, { timeout: 120000 });

/** AI 按商品现场生成模板（类目 + 标题规则 + 生图提示词），同 cid 只建一个。 */
export interface MiaoshouGeneratedTemplate {
  key: string;
  templateId: string;
  templateName: string;
  categoryId: string;
  categoryName: string;
  confidence: number;
  reason: string;
  source: 'ai-generated' | 'reused';
  /** 完整模板配置：前端立刻拿它去转换，不必等模板列表刷新 */
  template: Record<string, unknown>;
}
export const autofillMiaoshouTemplates = (data: {
  aiConfigId?: number;
  items: MiaoshouTemplateMatchInput[];
}) => request.post<unknown, { templates: MiaoshouGeneratedTemplate[]; created: number; reused: number }>(
  '/channels/miaoshou/temu-full/templates/autofill',
  data,
  { timeout: 300000 },
);
export const uploadMiaoshouImageLink = (imgUrl: string) => request.post<unknown, MiaoshouApiResponse>('/channels/miaoshou/temu-full/images/upload-link', { imgUrl, scene: 'product' }, { timeout: 60000 });
/** 尺寸图**: 给底图叠加真实尺寸的标注线(cm/in 双单位); 数字来自 skuMap, 不由 AI 生成 */
export const annotateMiaoshouSize = (data: {
  imageUrl: string;
  length?: number;
  width?: number;
  height?: number;
}) => request.post<unknown, MiaoshouApiResponse & { data?: { url?: string } }>('/channels/miaoshou/temu-full/images/annotate-size', data, { timeout: 60000 });
/** 产地字典：省份字段妙手只认它自己的地区 ID，前端下拉必须从这里取。 */
export interface MiaoshouOriginProvince { code: string; name: string }
export interface MiaoshouOriginCountry { code: string; name: string; provinces: MiaoshouOriginProvince[] }
export const getMiaoshouOriginOptions = () => request.get<unknown, MiaoshouOriginCountry[]>('/channels/miaoshou/temu-full/origin-options');export const startMiaoshouImageProcessing = (data: { imageUrl: string; aiConfigId: number; prompt: string }) => request.post<unknown, { materialId: number; version: number }>('/channels/miaoshou/temu-full/ai/process-image-url', data, { timeout: 30000 });

export async function waitForAiMaterialImage(materialId: number) {
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 2000));
    const current = await request.get<unknown, Record<string, any>>(`/ai-materials/${materialId}`);
    if (current.generationStatus === 'succeeded' && current.currentMediaUrl) return String(current.currentMediaUrl);
    if (current.generationStatus === 'failed' || current.generationStatus === 'interrupted') throw new Error(current.generationError || '图片生成失败');
  }
  throw new Error('AI 图片生成超时，请稍后到 AI 素材查看结果');
}

export async function generateProductImage(file: File, aiConfigId: number, prompt: string) {
  const form = new FormData();
  form.append('prompt', prompt);
  form.append('styleKey', 'original');
  form.append('aiConfigId', String(aiConfigId));
  form.append('generationMode', 'imageToImage');
  form.append('referenceImage', file);
  const material = await request.post<unknown, Record<string, any>>('/ai-materials', form, { timeout: 120000 });
  const generated = await request.post<unknown, Record<string, any>>(`/ai-materials/${material.id}/generate`, { version: material.version, requestId: crypto.randomUUID() });
  if (generated.status === 'failed') throw new Error(generated.errorMessage || '图片生成任务提交失败');
  return waitForAiMaterialImage(Number(material.id));
}

export function uploadListingImage(file: File) {
  const body = new FormData(); body.append('file', file);
  return request.post<unknown, { url: string; fileName: string }>('/uploads', body, { timeout: 120000 });
}

/**
 * 1688 货源选品接口。
 *
 * 字段与后端 `server/src/channels/alibaba1688` 的 DTO / 归一化结果一一对应，
 * 后端已经把 1688 原始字段收敛成统一结构，前端不直接消费平台原始响应。
 */

/** 能力状态：官方接口 / 降级实现 / 平台不支持 */
export type SourcingCapabilityStatus = 'supported' | 'derived' | 'unavailable';

export type SourcingSiteCode =
  | 'en'
  | 'ja'
  | 'ko'
  | 'ru'
  | 'vi'
  | 'es'
  | 'pt'
  | 'fr'
  | 'de'
  | 'th'
  | 'ar';

export type SourcingFilterCode =
  | 'shipIn24Hours'
  | 'shipIn48Hours'
  | 'certifiedFactory'
  | 'isOnePsale'
  | 'new7'
  | '1688Selection';

export type SourcingSortField = 'price' | 'monthSold' | 'rePurchaseRate';

export interface SourcingCapability {
  key: string;
  name: string;
  status: SourcingCapabilityStatus;
  api?: string;
  apis?: string[];
  note: string;
}

export interface SourcingCapabilitiesResult {
  capabilities: SourcingCapability[];
  mock: boolean;
}

export interface SourcingSite {
  code: SourcingSiteCode;
  label: string;
  region: string;
}

export interface SourcingSitesResult {
  sites: readonly SourcingSite[];
  defaultSite: SourcingSiteCode;
  note: string;
}

export interface SourcingFilter {
  code: SourcingFilterCode;
  label: string;
}

export interface SourcingFiltersResult {
  filters: readonly SourcingFilter[];
}

export interface SourcingPrice {
  /** 批发价 */
  price: number | null;
  promotionPrice: number | null;
  /** 代发价 */
  consignPrice: number | null;
  currency: string;
}

export interface SourcingSeller {
  openId: string | null;
  medalLevel: number | null;
  serviceScore: number | null;
}

export interface SourcingProduct {
  offerId: number;
  title: string;
  titleTrans: string | null;
  imageUrl: string | null;
  detailUrl: string;
  price: SourcingPrice;
  monthSold: number | null;
  /** 0~1 的小数 */
  repurchaseRate: number | null;
  minOrderQuantity: number | null;
  tradeScore: number | null;
  seller: SourcingSeller;
  shippingTimeGuarantee: string | null;
  isOnePsale: boolean;
  isSelection: boolean;
  raw: Record<string, unknown>;
}

export interface SourcingListResult {
  items: SourcingProduct[];
  page: number;
  pageSize: number;
  /** 平台不返回总数，只能判断是否可能还有下一页 */
  hasMore: boolean;
  note?: string;
}

export interface SourcingCategoryNode {
  categoryId: number;
  name: string;
  nameTrans: string | null;
  level: number | null;
  parentId: number | null;
}

export interface SourcingCategoryResult {
  parentId: number;
  items: SourcingCategoryNode[];
  note?: string;
}

export interface SourcingCategorySummary {
  categoryId: number;
  name: string;
  count: number;
}

export interface SourcingCategorySearchResult {
  items: SourcingCategorySummary[];
  degraded: boolean;
  note: string;
}

export interface SourcingSkuInfo {
  skuId?: number | string;
  specAttrs?: string;
  price?: string | number;
  amountOnSale?: number | string;
  [key: string]: unknown;
}

export interface SourcingSupplier {
  companyName?: string;
  sellerOpenId?: string;
  isFactory?: boolean;
  tpMember?: boolean;
  location?: string;
  [key: string]: unknown;
}

export interface SourcingProductDetail extends SourcingProduct {
  description: string | null;
  skuInfo: SourcingSkuInfo[];
  supplier: SourcingSupplier | null;
}

export interface QuerySourcingParams {
  keyword: string;
  country?: SourcingSiteCode;
  beginPage?: number;
  pageSize?: number;
  categoryId?: number;
  /** 多选筛选，逗号分隔 */
  filter?: string;
  sortField?: SourcingSortField;
  sortOrder?: 'asc' | 'desc';
  priceStart?: number;
  priceEnd?: number;
}

export interface QuerySourcingImageParams {
  imageAddress?: string;
  imageId?: string;
  country?: SourcingSiteCode;
  beginPage?: number;
  pageSize?: number;
  categoryId?: number;
}

export interface QuerySourcingSellerParams {
  sellerOpenId: string;
  country?: SourcingSiteCode;
  beginPage?: number;
  pageSize?: number;
}

export function saveSourcingProducts(items: SourcingProduct[]) {
  return request.post<unknown, { saved: number }>('/channels/1688/collections/products', { items });
}

/** 批量删除 1688 采集记录（本地表，最多 500 条/次） */
export function deleteCollectedSourcingProducts(ids: number[]) {
  return request.post<unknown, { data?: { removed?: number }; removed?: number }>('/channels/1688/collections/products/batch-delete', { ids });
}

export function deleteCollectedSourcingProduct(id: number) {
  return request.delete<unknown, { removed: number }>(`/channels/1688/collections/products/${id}`);
}

export function listCollectedSourcingProducts(params: { page?: number; pageSize?: number } = {}) {
  return request.get<unknown, { list: Array<{ id: number; offerId: string; title: string; imageUrl: string | null; detailUrl: string; productData: SourcingProduct; collectedAt: string; source: string; client?: string | null }>; total: number; page: number; pageSize: number }>('/channels/1688/collections/products', { params });
}

export interface SourcingExcelImportResult {
  saved: number;
  total: number;
  skipped: number;
  errors: Array<{ row: number; reason: string }>;
}

/** Excel 批量导入采集库：列名不固定（按别名识别），入库与浏览器插件同一条去重路径 */
export function importSourcingExcel(file: File) {
  const body = new FormData();
  body.append('file', file);
  return request.post<unknown, SourcingExcelImportResult>('/channels/1688/collections/import-excel', body, { timeout: 180000 });
}

export interface Ali1688BrowserTokenInfo { id: number; name: string; tokenPrefix: string; isActive: boolean; expiresAt: string; lastUsedAt: string | null; lastClient: string | null; createdAt: string }
export function listAli1688BrowserTokens() {
  return request.get<unknown, Ali1688BrowserTokenInfo[]>('/channels/1688/browser-tokens');
}
export function createAli1688BrowserToken(name: string) {
  return request.post<unknown, Ali1688BrowserTokenInfo & { token: string }>('/channels/1688/browser-tokens', { name });
}
export function revokeAli1688BrowserToken(id: number) {
  return request.delete(`/channels/1688/browser-tokens/${id}`);
}

export interface TemuShopOption {
  id: number;
  name: string;
  channel: string;
  region: string;
  isEnabled: boolean;
}

export interface TemuListingDraft {
  id: number;
  sourceProductId: number;
  sourceOfferId: string;
  shopId: number;
  shopName: string;
  title: string;
  description: string | null;
  categoryId: string | null;
  listingData: Record<string, unknown>;
  sourceSnapshot: Record<string, unknown>;
  status: 'draft' | 'pending_review' | 'approved';
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export function listTemuShops() {
  return request.get<unknown, TemuShopOption[]>('/shops');
}

export function createTemuListingDraft(data: { sourceProductId: number; shopId: number }) {
  return request.post<unknown, TemuListingDraft>('/channels/temu/listing-drafts', data);
}

export function listTemuListingDrafts(params: { page?: number; pageSize?: number; status?: string; keyword?: string } = {}) {
  return request.get<unknown, { list: TemuListingDraft[]; total: number; page: number; pageSize: number }>('/channels/temu/listing-drafts', { params });
}

export function getTemuListingDraft(id: number) {
  return request.get<unknown, TemuListingDraft>(`/channels/temu/listing-drafts/${id}`);
}

export function updateTemuListingDraft(id: number, data: { title?: string; description?: string | null; categoryId?: string | null; listingData?: Record<string, unknown> }) {
  return request.patch<unknown, TemuListingDraft>(`/channels/temu/listing-drafts/${id}`, data);
}

export function submitTemuListingDraftReview(id: number) {
  return request.post<unknown, TemuListingDraft>(`/channels/temu/listing-drafts/${id}/submit-review`);
}

export function approveTemuListingDraft(id: number) {
  return request.post<unknown, TemuListingDraft>(`/channels/temu/listing-drafts/${id}/approve`);
}

export function listSourcingCollectionRules() {
  return request.get<unknown, Array<{ id: number; name: string; keyword: string; country: string; intervalMinutes: number; isActive: boolean; lastStatus: string; lastError: string | null; lastRunAt: string | null }>>('/channels/1688/collections/rules');
}
export function listSourcingCollectionRuns() {
  return request.get<unknown, { list: Array<{ id: number; ruleId: number | null; source: string; status: string; foundCount: number; savedCount: number; errorMessage: string | null; createdAt: string }>; total: number }>('/channels/1688/collections/runs');
}

export function createSourcingCollectionRule(data: { name: string; keyword: string; country: string; intervalMinutes: number }) {
  return request.post('/channels/1688/collections/rules', data);
}

export function setSourcingCollectionRuleActive(id: number, isActive: boolean) {
  return request.post(`/channels/1688/collections/rules/${id}/active`, { isActive });
}

/** 能力矩阵（同时返回当前是否 mock 数据） */
export function getSourcingCapabilities() {
  return request.get<unknown, SourcingCapabilitiesResult>('/channels/1688/capabilities');
}

/** 站点（语言市场）列表 */
export function getSourcingSites() {
  return request.get<unknown, SourcingSitesResult>('/channels/1688/sites');
}

/** 筛选条件字典 */
export function getSourcingFilters() {
  return request.get<unknown, SourcingFiltersResult>('/channels/1688/filters');
}

/** 类目列表：categoryId=0 取一级，传父 ID 取子级 */
export function listSourcingCategories(data: { categoryId?: number; country?: SourcingSiteCode }) {
  return request.post<unknown, SourcingCategoryResult>('/channels/1688/categories', data);
}

/** 类目搜索（降级实现：由商品结果聚合） */
export function searchSourcingCategories(data: { keyword: string; country?: SourcingSiteCode }) {
  return request.post<unknown, SourcingCategorySearchResult>(
    '/channels/1688/categories/search',
    data,
  );
}

/** 商品搜索 / 关键词搜索 */
export function searchSourcingProducts(data: QuerySourcingParams) {
  return request.post<unknown, SourcingListResult>('/channels/1688/products/search', data);
}

/** 图搜：imageAddress 与 imageId 二选一 */
export function searchSourcingByImage(data: QuerySourcingImageParams) {
  return request.post<unknown, SourcingListResult>('/channels/1688/products/image-search', data);
}

/** 商品详情（单次一个 offerId） */
export function getSourcingProductDetail(data: { offerId: number; country?: SourcingSiteCode }) {
  return request.post<unknown, SourcingProductDetail>('/channels/1688/products/detail', data);
}

/** 店铺搜索：按 sellerOpenId 拉在售商品 */
export function searchSourcingBySeller(data: QuerySourcingSellerParams) {
  return request.post<unknown, SourcingListResult>('/channels/1688/sellers/search', data);
}

/** 上传图片换 imageId（供图搜使用） */
export function uploadSourcingImage(data: { imageBase64: string }) {
  return request.post<unknown, { imageId: string; usable: boolean; note?: string }>(
    '/channels/1688/images/upload',
    data,
  );
}
