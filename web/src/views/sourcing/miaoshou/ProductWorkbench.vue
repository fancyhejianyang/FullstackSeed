<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { UploadRequestOptions } from 'element-plus';
import {
  createMiaoshouFullItem,
  getMiaoshouCategoryRules,
  getMiaoshouOriginOptions,
  getMiaoshouPublicDetail,
  listMiaoshouFullBoxItems,
  listMiaoshouPublicItems,
  publishMiaoshouFullItems,
  transformMiaoshouProduct,
  uploadListingImage,
  type MiaoshouFullItem,
  type MiaoshouOriginCountry,
} from '@/api/sourcing';
import { appendRecord } from './ledgerStore';
import { computePrice } from './pricing';
import { groupMissingFields, missingLabel, missingSummary } from './labels';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import type { CategoryRulePayload, SkuRow, TemuTemplate, WorkRow, WriteRecord } from './types';
import ImageEditDialog from './ImageEditDialog.vue';
import PreviewDialog from './PreviewDialog.vue';

const props = defineProps<{
  shopId?: number;
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>;
  aiConfigId?: number;
  imageAiConfigId?: number;
  template: TemuTemplate | null;
  /** 从商品处理台"查看/编辑"跳进来时，直接打开这一行；1688 行带 kind=ali1688 */
  focusRow?: MiaoshouFullItem | WorkRow | null;
}>();
const emit = defineEmits<{ (event: 'wrote', record: WriteRecord): void; (event: 'back'): void }>();

const PAGE_SIZE = 20;
const source = ref<'noClaimed' | 'fullBox'>('fullBox');
const rows = ref<MiaoshouFullItem[]>([]);
const loading = ref(false);
const pageNo = ref(1);
const total = ref(0);
const keyword = ref('');
const activeRow = ref<MiaoshouFullItem | null>(null);
/** 当前编辑的是妙手采集箱商品还是 1688 采集库商品：决定送 AI 的 sourceType */
const activeSourceType = ref<'miaoshou' | 'ali1688'>('miaoshou');
const detail = ref<Record<string, any> | null>(null);
const detailLoading = ref(false);
const result = ref<Record<string, any> | null>(null);
const rules = ref<CategoryRulePayload | null>(null);
const rulesLoading = ref(false);
const aiLoading = ref(false);
const writeLoading = ref(false);
const generatedImages = ref<string[]>([]);
const manualPriceKeys = ref<Set<string>>(new Set());
const imageTab = ref<'generated' | 'collected' | 'sku'>('generated');
const editingImage = ref('');
const editVisible = ref(false);
const previewVisible = ref(false);
const detailVisible = ref(false);
const writeTarget = ref<'draft' | 'publish'>('draft');
/** 列表勾选的全托采集箱明细 ID（collectBoxDetailId），批量发布用。 */
const selectedIds = ref<Set<number>>(new Set());
const publishLoading = ref(false);

const visibleRows = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  if (!term) return rows.value;
  return rows.value.filter((row) => String(row.title ?? '').toLowerCase().includes(term) || String(itemId(row)).includes(term));
});

const collectedImages = computed<string[]>(() => {
  const list = (detail.value?.imgUrls ?? []) as string[];
  return Array.isArray(list) ? list.filter(Boolean) : [];
});
const skuImages = computed<string[]>(() => {
  const map = result.value?.skuMap;
  if (!map || typeof map !== 'object') return [];
  return [...new Set(Object.values(map as Record<string, SkuRow>).map((sku) => sku?.imgUrl).filter(Boolean) as string[])];
});
const tabImages = computed<string[]>(() => {
  if (imageTab.value === 'generated') return generatedImages.value;
  if (imageTab.value === 'collected') return collectedImages.value;
  return skuImages.value;
});
/** 当前分组为空时回退到任意有图的分组，避免整块区域空白。 */
const currentImage = computed(() => {
  const fromTab = tabImages.value[imageIndex.value] ?? tabImages.value[0];
  return fromTab ?? result.value?.imgUrls?.[0] ?? generatedImages.value[0] ?? collectedImages.value[0] ?? skuImages.value[0] ?? '';
});
const imageIndex = ref(0);
const mainImageUrl = computed(() => String(result.value?.imgUrls?.[0] ?? ''));
const skuRows = computed<Array<{ key: string; sku: SkuRow }>>(() => {
  const map = result.value?.skuMap;
  if (!map || typeof map !== 'object') return [];
  return Object.entries(map as Record<string, SkuRow>).map(([key, sku]) => ({ key, sku }));
});
const requiredRules = computed(() => (rules.value?.productAttributeRules ?? []).filter((rule) => rule.required));
const missingFields = computed<string[]>(() => (Array.isArray(result.value?.missingFields) ? (result.value!.missingFields as string[]) : []));
const missingGroups = computed(() => groupMissingFields(missingFields.value));
const missingSummaryText = computed(() => missingSummary(missingFields.value));
const resolvedRequired = computed(() => {
  const selected = new Set<number>((result.value?.attributes ?? []).map((item: any) => Number(item.pid)));
  return requiredRules.value.filter((rule) => selected.has(rule.pid)).length;
});
const totalPrice = computed(() => {
  const prices = skuRows.value.map(({ sku }) => Number(sku.price)).filter((value) => Number.isFinite(value) && value > 0);
  if (!prices.length) return 0;
  return Math.round(prices.reduce((sum, value) => sum + value, 0) / prices.length * 100) / 100;
});

function resultData(response: any): any { return response?.data?.data ?? response?.data ?? response; }
function itemId(row: MiaoshouFullItem): number {
  return Number(row.commonCollectBoxDetailId ?? row.detailId ?? row.collectBoxDetailId ?? row.id ?? 0) || 0;
}
/** 同一个采集箱商品可能同时挂在多个店铺下（commonCollectBoxDetailId 相同），列表 key 要带上明细 ID。 */
function rowKey(row: MiaoshouFullItem): string {
  return `${itemId(row)}-${String(row.collectBoxDetailId ?? row.detailId ?? '')}`;
}
/** 发布接口要的是全托采集箱明细 ID（collectBoxDetailId），不是公共箱 ID。 */
function boxDetailId(row: MiaoshouFullItem | null): number {
  return Number(row?.collectBoxDetailId ?? row?.detailId ?? 0) || 0;
}

/** 发布必须传"该商品已认领的店铺"，否则妙手会报"没有需要发布的数据"。 */
function rowShopIds(row: MiaoshouFullItem | null): number[] {
  const list = row?.collectBoxDetailShopList ?? [];
  const ids = list.map((item) => Number(item?.shopId)).filter((id) => Number.isFinite(id) && id > 0);
  if (ids.length) return ids;
  return props.shopId ? [props.shopId] : [];
}

function shopName(shopId: number): string {
  return props.shops.find((shop) => shop.shopId === shopId)?.platformShopName || props.shops.find((shop) => shop.shopId === shopId)?.shopNick || String(shopId);
}

function rowShopLabel(row: MiaoshouFullItem): string {
  return rowShopIds(row).map(shopName).join('、');
}

/** 取发布结果：后端统一包了一层 data，这里两种形态都兼容。 */
function unwrapPublish(response: any) {
  return (response?.data ?? response) as { list?: Array<Record<string, any>>; published?: number; failed?: number; pending?: number };
}

function toggleSelect(id: number) {
  if (!id) return;
  const next = new Set(selectedIds.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  selectedIds.value = next;
}

function clearSelection() {
  selectedIds.value = new Set();
}

/** 批量发布：按"商品已认领的店铺"分组提交，妙手只接受对应店铺。 */
async function publishSelected() {
  if (!selectedIds.value.size) return;
  const groups = new Map<number, number[]>();
  for (const row of rows.value) {
    const id = boxDetailId(row);
    if (!selectedIds.value.has(id)) continue;
    for (const shop of rowShopIds(row)) {
      const list = groups.get(shop) ?? [];
      list.push(id);
      groups.set(shop, list);
    }
  }
  if (!groups.size) { ElMessage.warning('这些商品还没有认领店铺，无法发布'); return; }

  publishLoading.value = true;
  const failures: string[] = [];
  let published = 0;
  try {
    for (const [shop, ids] of groups) {
      const publishKey = idempotencyKeyFor('miaoshou-publish', `${shop}-${ids.join(',')}`);
      const response = await publishMiaoshouFullItems({ shopIds: [shop], detailIds: ids, waitMs: 24000 }, { idempotencyKey: publishKey });
      releaseIdempotencyKey('miaoshou-publish', `${shop}-${ids.join(',')}`);
      const result = unwrapPublish(response);
      published += Number(result.published ?? 0);
      for (const item of result.list ?? []) {
        if (item.status === 'success') continue;
        failures.push(`${shopName(shop)} · ${String(item.title ?? item.detailId).slice(0, 18)}：${item.reason || '发布未完成'}`);
      }
    }
    if (published) ElMessage.success(`${published} 个商品已发布到店铺后台，到 Temu 卖家中心提交审核后上线`);
    if (failures.length) ElMessage.warning({ message: `有 ${failures.length} 个未发布成功：${failures.slice(0, 3).join('；')}${failures.length > 3 ? ' …' : ''}`, duration: 8000 });
    clearSelection();
    await loadItems();
  } catch (error) {
    toastError(error, '发布失败');
  } finally { publishLoading.value = false; }
}
function apiErrorText(error: unknown): string {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  return error instanceof Error ? error.message : '';
}
function toastError(error: unknown, fallback: string) {
  ElMessage.error({ message: apiErrorText(error) || fallback, grouping: true });
}
async function retryOnRateLimit<T>(run: () => Promise<T>, attempts = 2): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await run(); } catch (error) {
      if (attempt >= attempts || !apiErrorText(error).includes('频率超限')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
}

async function loadItems() {
  loading.value = true;
  clearSelection();
  try {
    if (source.value === 'fullBox') {
      const data = resultData(await retryOnRateLimit(() => listMiaoshouFullBoxItems({ pageNo: pageNo.value, pageSize: PAGE_SIZE })));
      rows.value = data?.detailList ?? data?.list ?? [];
      total.value = (pageNo.value - 1) * PAGE_SIZE + rows.value.length + (rows.value.length >= PAGE_SIZE ? 1 : 0);
    } else {
      const data = resultData(await retryOnRateLimit(() => listMiaoshouPublicItems({ pageNo: pageNo.value, pageSize: PAGE_SIZE, filter: { tabPaneName: 'noClaimed' } })));
      rows.value = data?.detailList ?? data?.list ?? data?.records ?? data?.items ?? [];
      total.value = Number(data?.total ?? data?.totalCount ?? rows.value.length);
    }
  } catch (error) { toastError(error, '获取妙手采集箱失败'); }
  finally { loading.value = false; }
}

function switchSource() {
  pageNo.value = 1;
  resetProduct();
  void loadItems();
}

function resetProduct() {
  activeRow.value = null; detail.value = null; result.value = null;
  activeSourceType.value = 'miaoshou';
  rules.value = null; generatedImages.value = []; manualPriceKeys.value = new Set(); imageTab.value = 'generated';
}

async function chooseItem(row: MiaoshouFullItem | WorkRow) {
  const workRow = row as WorkRow;
  const isAli1688 = workRow?.kind === 'ali1688';
  activeSourceType.value = isAli1688 ? 'ali1688' : 'miaoshou';
  activeRow.value = row as MiaoshouFullItem;
  result.value = null; generatedImages.value = []; manualPriceKeys.value = new Set(); rules.value = null;
  imageTab.value = 'generated'; imageIndex.value = 0;

  // 1688 行没有妙手明细 ID，采集资料就是全部事实来源，直接拿来编辑与重跑 AI
  if (isAli1688) {
    const payload = (workRow.payload ?? (workRow.raw as Record<string, any>)?.productData ?? workRow.raw ?? {}) as Record<string, any>;
    const images = Array.isArray(workRow.images) ? workRow.images.filter(Boolean) : [];
    detail.value = { ...payload, imgUrls: images.length ? images : payload.imgUrls };
    imageTab.value = 'collected';
    detailLoading.value = false;
    return;
  }

  const id = itemId(row as MiaoshouFullItem);
  if (!id) { detail.value = row as Record<string, any>; return; }
  detailLoading.value = true;
  try {
    detail.value = unwrapDetail(await retryOnRateLimit(() => getMiaoshouPublicDetail({ commonCollectBoxDetailId: id }))) ?? (row as Record<string, any>);
    // 采集图是选品后的第一手资料，默认停在采集图而不是空的生成图。
    if (!generatedImages.value.length) imageTab.value = 'collected';
  } catch (error) { detail.value = row as Record<string, any>; toastError(error, '读取商品详情失败'); }
  finally { detailLoading.value = false; }
}

function unwrapDetail(response: any): Record<string, any> | null {
  const data = resultData(response);
  if (!data || typeof data !== 'object') return null;
  const box = (data as Record<string, any>).editCommonCollectBoxDetail;
  const item = Array.isArray(box) ? box[0] : box;
  if (item && typeof item === 'object') return (item.siteCollectItemInfo ?? item) as Record<string, any>;
  const info = (data as Record<string, any>).siteCollectItemInfo;
  if (info && typeof info === 'object') return info as Record<string, any>;
  return Object.keys(data as Record<string, any>).length ? (data as Record<string, any>) : null;
}

async function uploadImage(file: File) {
  try {
    const uploaded = await uploadListingImage(file);
    if (!uploaded?.url) throw new Error('上传返回缺少图片地址');
    generatedImages.value.unshift(uploaded.url);
    imageTab.value = 'generated';
    ElMessage.success('图片已上传');
  } catch (error) { toastError(error, '图片上传失败'); }
}
function uploadRequest(options: UploadRequestOptions) { return uploadImage(options.file as File); }

/** 送给模型的图片：生成/上传图优先，再补采集图，去重后最多 8 张。 */
function modelImages(): string[] {
  const merged = [...generatedImages.value, ...collectedImages.value].filter(Boolean);
  return [...new Set(merged)].slice(0, 8);
}

async function runAi() {
  if (!props.aiConfigId) { ElMessage.warning('先在顶部填写已启用的内容创作 AI 配置 ID'); return; }
  if (!detail.value && !generatedImages.value.length) { ElMessage.warning('请选择采集商品或先上传商品图'); return; }
  aiLoading.value = true;
  try {
    const response = await transformMiaoshouProduct({
      aiConfigId: props.aiConfigId,
      shopId: props.shopId,
      sourceData: detail.value ?? { title: '以图建品' },
      sourceType: activeSourceType.value,
      imageUrls: modelImages(),
      categoryId: props.template?.categoryId || undefined,
      titleRule: props.template?.titleRule || undefined,
      originCountry: props.template?.originCountry || undefined,
      originProvince: props.template?.originProvince || undefined,
      // 模板勾选的属性让 AI 重点输出；配了默认值的，AI 判断不出来就按默认值补。
      selectedPids: props.template?.selectedPids?.length ? props.template.selectedPids : undefined,
      attributeDefaults: props.template?.attributeDefaults?.length ? props.template.attributeDefaults : undefined,
      // 模板默认包装尺寸重量：AI 判断不出来时兜底，服务端会记进 defaultedFields
      defaultPackage: props.template?.defaultPackage,
    });
    const body: any = (response as any)?.data ?? response;
    const info = body?.siteCollectItemInfo ?? (response as any)?.siteCollectItemInfo ?? body;
    result.value = info as Record<string, any>;
    if (props.shopId) {
      const site = props.shops.find((shop) => Number(shop.shopId) === Number(props.shopId))?.site;
      result.value!.collectBoxDetailShopList = [{ shopId: props.shopId, ...(site ? { site } : {}) }];
    }
    await loadRules(Number(result.value!.cid));
    applyTemplatePrice(false);
    ElMessage.success('AI 已生成 Temu 全托规格，请核对属性与价格');
  } catch (error) { toastError(error, 'AI 转换失败'); }
  finally { aiLoading.value = false; }
}

async function loadRules(cid: number) {
  rules.value = null;
  if (!cid) return;
  rulesLoading.value = true;
  try {
    const response = await getMiaoshouCategoryRules({ cid, shopIds: props.shopId ? [props.shopId] : undefined });
    const payload = resultData(response);
    rules.value = {
      productAttributeRules: (Array.isArray(payload?.productAttributeRules) ? payload.productAttributeRules : []).map((rule: any) => ({
        pid: Number(rule.pid),
        name: String(rule.name ?? ''),
        required: Boolean(rule.required),
        valueType: String(rule.valueType ?? ''),
        chooseMaxNum: Number(rule.chooseMaxNum) || 1,
        values: (Array.isArray(rule.values) ? rule.values : []).map((value: any) => ({ vid: Number(value.vid), name: String(value.name ?? '') })),
      })),
      saleAttributeRules: (Array.isArray(payload?.saleAttributeRules) ? payload.saleAttributeRules : []).map((rule: any) => ({
        name: String(rule.name ?? ''),
        parentSpecId: Number(rule.parentSpecId) || 0,
        required: Boolean(rule.required),
      })),
    };
  } catch (error) { toastError(error, '读取类目官方属性失败'); }
  finally { rulesLoading.value = false; }
}

/** 模板公式价：手动改过的 SKU 不重复计算。 */
function applyTemplatePrice(force: boolean) {
  if (!result.value?.skuMap || !props.template) return;
  const collectPrices = (detail.value?.skuMap ?? {}) as Record<string, any>;
  const rawPrice = detail.value?.price as unknown;
  const fallback = typeof rawPrice === 'number'
    ? rawPrice
    : rawPrice && typeof rawPrice === 'object'
      // 1688 采集价是 { price, promotionPrice, consignPrice } 结构，按代发价优先
      ? Number((rawPrice as Record<string, unknown>).consignPrice ?? (rawPrice as Record<string, unknown>).promotionPrice ?? (rawPrice as Record<string, unknown>).price ?? 0) || 0
      : 0;
  for (const [key, sku] of Object.entries(result.value.skuMap as Record<string, SkuRow>)) {
    if (!force && manualPriceKeys.value.has(key)) continue;
    const collect = Number(collectPrices[key]?.price ?? fallback) || 0;
    // 没有采集价（例如从写入记录重写）时不覆盖已有价格，否则公式会把价格算成纯加价。
    if (collect <= 0) continue;
    sku.price = computePrice(collect, props.template.pricing).toFixed(2);
  }
}

function onAttributeChange(pid: number, vids: number[] | number | null) {
  if (!result.value) return;
  const rule = rules.value?.productAttributeRules.find((item) => item.pid === pid);
  const kept = (result.value.attributes ?? []).filter((item: any) => Number(item.pid) !== pid);
  const list = vids === null || vids === undefined ? [] : Array.isArray(vids) ? vids : [vids];
  const next = list.map((vid) => ({
    pid, vid: Number(vid), name: rule?.name ?? '', value: rule?.values.find((item) => item.vid === Number(vid))?.name ?? '',
  }));
  result.value.attributes = [...kept, ...next];
  if (rule?.required) {
    const marker = `attributes.${rule.name}`;
    const rest = (result.value.missingFields ?? []).filter((field: string) => field !== marker);
    result.value.missingFields = next.length ? rest : [...rest, marker];
  }
}

function attributeModel(pid: number): number[] {
  return (result.value?.attributes ?? []).filter((item: any) => Number(item.pid) === pid).map((item: any) => Number(item.vid));
}

/** 产地字典：国家存 ISO 两位码，省份存妙手地区 ID，都不能手填。 */
const originCountries = ref<MiaoshouOriginCountry[]>([]);
const originCountryCode = computed(() => String(result.value?.productOriginCountry ?? ''));
const originProvinceOptions = computed(() => originCountries.value.find((item) => item.code === originCountryCode.value)?.provinces ?? []);

async function loadOriginCountries() {
  if (originCountries.value.length) return;
  try {
    originCountries.value = (await getMiaoshouOriginOptions()) ?? [];
  } catch { /* 字典拿不到就退回手填，不阻断主流程 */ }
}

/** 产地：Temu 要求「产地为中国必须选到省份」，这里就地改并同步缺失项。 */
function setOrigin(patch: { country?: string; province?: string }) {
  if (!result.value) return;
  if (patch.country !== undefined) {
    result.value.productOriginCountry = patch.country;
    // 换国家就把省份清掉，避免留着上一个国家的地区 ID
    if (patch.province === undefined) result.value.productOriginProvince = '';
  }
  if (patch.province !== undefined) result.value.productOriginProvince = patch.province;
  const country = String(result.value.productOriginCountry ?? '');
  const province = String(result.value.productOriginProvince ?? '').trim();
  const needsProvince = /中国|china|^cn$/i.test(country) && !province;
  const rest = (result.value.missingFields ?? []).filter((field: string) => field !== 'productOriginProvince');
  result.value.missingFields = needsProvince ? [...rest, 'productOriginProvince'] : rest;
}

function setMainImage(url: string) {
  if (!result.value) return;
  const rest = (result.value.imgUrls ?? []).filter((item: string) => item !== url);
  result.value.imgUrls = [url, ...rest];
  ElMessage.success('已设为主图');
}

function openEditor(url: string) {
  editingImage.value = url;
  editVisible.value = true;
}

function onImageReplaced(url: string) {
  if (!url) return;
  generatedImages.value = [url, ...generatedImages.value.filter((item) => item !== url)];
  imageTab.value = 'generated';
  editVisible.value = false;
  if (result.value) {
    const rest = (result.value.imgUrls ?? []).filter((item: string) => item !== editingImage.value);
    result.value.imgUrls = [url, ...rest].slice(0, 8);
  }
}

function addSku() {
  if (!result.value) return;
  const map = (result.value.skuMap ?? {}) as Record<string, SkuRow>;
  const key = `SKU${Object.keys(map).length + 1}`;
  map[key] = { key, itemNum: '', imgUrl: mainImageUrl.value || currentImage.value || null, price: '', length: '', width: '', height: '', weight: '', netWeight: null };
  result.value.skuMap = { ...map };
}

function removeSku(key: string) {
  if (!result.value) return;
  const map = { ...((result.value.skuMap ?? {}) as Record<string, SkuRow>) };
  delete map[key];
  result.value.skuMap = map;
}

/** 同款商品各规格的包装尺寸通常一致：把首个 SKU 的尺寸重量套到还空着的行上。 */
function copySkuMeasures() {
  if (!result.value?.skuMap) return;
  const map = result.value.skuMap as Record<string, SkuRow>;
  const rows = Object.values(map);
  const first = rows.find((sku) => String(sku.length ?? '').trim() || String(sku.weight ?? '').trim());
  if (!first) { ElMessage.warning('首个 SKU 还没有尺寸或重量可套用'); return; }
  let filled = 0;
  for (const sku of rows) {
    for (const field of ['length', 'width', 'height', 'weight'] as const) {
      if (!String(sku[field] ?? '').trim() && String(first[field] ?? '').trim()) {
        sku[field] = first[field];
        filled += 1;
      }
    }
  }
  ElMessage.success(filled ? `已补齐 ${filled} 个尺寸/重量字段` : '所有 SKU 的尺寸重量都已填写');
}

function validateBeforeWrite(): string {
  if (!result.value) return '请先做 AI 转换';
  if (!props.shopId) return '请在顶部选择妙手 Temu 全托店铺';
  if (missingFields.value.length) return `还有 ${missingFields.value.length} 项待补（${missingSummaryText.value}），先补齐再写入`;
  if (!skuRows.value.length) return 'Temu 全托 SKU 不能为空';
  if (skuRows.value.some(({ sku }) => !(Number(sku.price) > 0))) return '请补齐所有 SKU 价格';
  return '';
}

async function writeToMiaoshou() {
  const invalid = validateBeforeWrite();
  if (invalid) { ElMessage.warning(invalid); return; }
  writeLoading.value = true;
  const info = result.value!;
  const shouldPublish = writeTarget.value === 'publish';
  const record: WriteRecord = {
    id: `wr-${Date.now()}`,
    title: String(info.title ?? '未命名商品'),
    cover: String(info.imgUrls?.[0] ?? ''),
    at: Date.now(),
    status: 'failed',
    target: shouldPublish ? '妙手 Temu 全托 · 写入并发布' : '妙手 Temu 全托 · 未发布',
    cid: String(info.cid ?? ''),
    generatedImages: generatedImages.value.length,
    collectedImages: collectedImages.value.length,
    shopId: props.shopId,
    publishStatus: 'none',
    payload: JSON.parse(JSON.stringify(info)),
  };
  try {
    // 同一件商品写入成功前复用同一个幂等键，超时重试不会重复建品
    const writeTargetId = String((activeRow.value && itemId(activeRow.value)) || info.title || '');
    const writeKey = idempotencyKeyFor('miaoshou-create', writeTargetId);
    const response = await createMiaoshouFullItem({ siteCollectItemInfo: info }, { idempotencyKey: writeKey });
    releaseIdempotencyKey('miaoshou-create', writeTargetId);
    const detailId = Number((response as any)?.detailId ?? (response as any)?.data?.detailId ?? 0) || null;
    record.status = 'success';
    record.detailId = detailId;

    if (shouldPublish) {
      if (!detailId) {
        record.publishStatus = 'failed';
        record.publishMessage = '已写入采集箱，但没取到明细 ID，请到左侧列表勾选后发布';
      } else {
        const list = (info.collectBoxDetailShopList as Array<{ shopId?: number }> | undefined) ?? [];
        const publishShop = Number(list[0]?.shopId) || props.shopId!;
        try {
          const publishTarget = `${publishShop}-${detailId}`;
          const publishKey = idempotencyKeyFor('miaoshou-publish', publishTarget);
          const response = await publishMiaoshouFullItems({ shopIds: [publishShop], detailIds: [detailId], waitMs: 24000 }, { idempotencyKey: publishKey });
          releaseIdempotencyKey('miaoshou-publish', publishTarget);
          const result = unwrapPublish(response);
          const hit = (result.list ?? [])[0];
          if (hit?.status === 'success') record.publishStatus = 'published';
          else {
            record.publishStatus = 'failed';
            record.publishMessage = String(hit?.reason || (hit?.status === 'unknown' ? '发布任务已提交，妙手后台还没回写结果' : '发布未成功'));
          }
        } catch (error) {
          record.publishStatus = 'failed';
          record.publishMessage = apiErrorText(error) || '发布失败';
        }
      }
    }

    appendRecord(record);
    emit('wrote', record);
    previewVisible.value = false;
    if (record.publishStatus === 'published') ElMessage.success('已写入并发布到店铺后台，到 Temu 卖家中心提交审核后上线');
    else if (record.publishStatus === 'failed') ElMessage.warning({ message: `已写入采集箱，发布未成功：${record.publishMessage}`, duration: 6000 });
    else ElMessage.success('已写入妙手全托采集箱，状态为未发布');
    result.value = null;
    await loadItems();
  } catch (error) {
    record.message = apiErrorText(error) || '写入失败';
    appendRecord(record);
    emit('wrote', record);
    toastError(error, '写入妙手失败');
  } finally { writeLoading.value = false; }
}

function openPreview() {
  const invalid = validateBeforeWrite();
  if (invalid) { ElMessage.warning(invalid); return; }
  previewVisible.value = true;
}

watch(() => props.template?.id, () => { if (result.value) applyTemplatePrice(false); });
onMounted(() => {
  void loadOriginCountries();
  if (props.focusRow) void chooseItem(props.focusRow);
  void loadItems();
});
defineExpose({
  loadItems,
  /** 写入记录「重写」：把历史提交的商品数据装回工作台继续改。 */
  loadFromPayload: (payload: Record<string, any>) => {
    activeRow.value = { title: String(payload?.title ?? '历史记录'), imgUrls: (payload?.imgUrls ?? []) as string[] } as MiaoshouFullItem;
    detail.value = { title: payload?.title ?? '', imgUrls: payload?.imgUrls ?? [] };
    result.value = JSON.parse(JSON.stringify(payload));
    generatedImages.value = [];
    manualPriceKeys.value = new Set();
    imageTab.value = (payload?.imgUrls ?? []).length ? 'collected' : 'generated';
    imageIndex.value = 0;
    void loadRules(Number(payload?.cid));
    applyTemplatePrice(false);
  },
});
</script>

<template>
  <div class="pw">
    <section class="pw-list">
      <header class="list-head">
        <div class="list-title">
          <h3>{{ source === 'fullBox' ? '妙手 Temu 全托采集箱' : '公共采集箱 · 未认领' }}</h3>
          <el-radio-group v-model="source" size="small" @change="switchSource">
            <el-radio-button value="fullBox">全托箱</el-radio-button>
            <el-radio-button value="noClaimed">公共箱</el-radio-button>
          </el-radio-group>
        </div>
        <div class="list-tools">
          <el-input v-model="keyword" size="small" placeholder="按标题或 ID 过滤" clearable />
          <el-button size="small" :loading="loading" @click="loadItems">刷新</el-button>
        </div>
        <div v-if="source === 'fullBox' && selectedIds.size" class="batch-bar">
          <span class="hint">已选 {{ selectedIds.size }} 个</span>
          <div class="batch-actions">
            <el-button size="small" type="primary" :loading="publishLoading" @click="publishSelected">发布</el-button>
            <el-button size="small" text @click="clearSelection">取消</el-button>
          </div>
        </div>
      </header>

      <el-scrollbar class="list-body" v-loading="loading">
        <div
          v-for="row in visibleRows"
          :key="rowKey(row)"
          class="row"
          :class="{ active: activeRow && rowKey(activeRow) === rowKey(row), picked: selectedIds.has(boxDetailId(row)) }"
          @click="chooseItem(row)"
        >
          <el-checkbox
            v-if="source === 'fullBox'"
            class="row-check"
            :model-value="selectedIds.has(boxDetailId(row))"
            @click.stop
            @change="toggleSelect(boxDetailId(row))"
          />
          <el-image v-if="row.thumbnail || (row.imgUrls as string[] | undefined)?.[0]" :src="row.thumbnail || (row.imgUrls as string[])[0]" fit="cover" />
          <div v-else class="row-placeholder">无图</div>
          <div class="row-main">
            <div class="row-title">{{ row.title || `商品 ${itemId(row)}` }}</div>
            <div class="row-meta">
              ID {{ itemId(row) }}<span v-if="row.price"> · 采集价 {{ row.price }}</span><span v-if="rowShopLabel(row)"> · {{ rowShopLabel(row) }}</span>
            </div>
          </div>
        </div>
        <el-empty v-if="!visibleRows.length && !loading" :description="source === 'fullBox' ? '全托采集箱暂无商品' : '公共箱没有未认领商品'" :image-size="70" />
      </el-scrollbar>
      <div class="list-foot">
        <el-pagination v-model:current-page="pageNo" small layout="prev, pager, next" :total="total" :page-size="PAGE_SIZE" @current-change="loadItems" />
      </div>
    </section>

    <section class="pw-edit">
      <div class="editor-bar">
        <el-button text size="small" @click="emit('back')">← 返回商品处理</el-button>
        <span class="hint">单商品精细编辑：核对属性、SKU、图片后再写入</span>
      </div>
      <el-empty v-if="!activeRow" description="左侧选一个采集商品，或先上传图片以图建品">
        <el-upload :show-file-list="false" :http-request="uploadRequest" accept="image/png,image/jpeg,image/webp">
          <el-button type="primary">上传图片建品</el-button>
        </el-upload>
      </el-empty>

      <template v-else>
        <header class="edit-head">
          <div class="edit-title">
            <h3>{{ (result?.title as string) || (detail?.title as string) || '未命名商品' }}</h3>
            <div class="tags">
              <el-tag v-if="result" size="small" type="success">AI 已生成</el-tag>
              <el-tag v-else size="small" type="info">未转换</el-tag>
              <el-tag v-if="template" size="small">{{ template.name }} · {{ template.categoryId || '未绑定类目' }}</el-tag>
              <el-tag v-if="missingFields.length" size="small" type="warning">待补 {{ missingFields.length }} 项</el-tag>
            </div>
          </div>
          <div class="edit-actions">
            <el-upload :show-file-list="false" :http-request="uploadRequest" accept="image/png,image/jpeg,image/webp">
              <el-button size="small">上传图片</el-button>
            </el-upload>
            <el-button size="small" :loading="aiLoading" type="primary" @click="runAi">{{ result ? '重新 AI 转换' : 'AI 转换为 Temu 规格' }}</el-button>
          </div>
        </header>

        <div class="edit-body" v-loading="detailLoading">
          <div class="pane-images">
            <el-tabs v-model="imageTab" class="image-tabs">
              <el-tab-pane :label="`生成图 ${generatedImages.length}`" name="generated" />
              <el-tab-pane :label="`采集图 ${collectedImages.length}`" name="collected" />
              <el-tab-pane :label="`SKU图 ${skuImages.length}`" name="sku" />
            </el-tabs>
            <div class="main-image">
              <el-image v-if="currentImage" :src="currentImage" fit="contain" :preview-src-list="tabImages.length ? tabImages : [currentImage]" />
              <div v-else class="main-empty">还没有图片，可上传商品图或先做 AI 处理</div>
            </div>
            <div class="thumbs">
              <div v-for="(url, position) in tabImages" :key="url" class="thumb" :class="{ active: position === imageIndex, main: url === mainImageUrl }">
                <el-image :src="url" fit="cover" @click="imageIndex = position" />
                <div class="thumb-actions">
                  <el-button v-if="result" text size="small" @click="setMainImage(url)">主图</el-button>
                  <el-button text size="small" @click="openEditor(url)">编辑</el-button>
                </div>
              </div>
              <div v-if="!tabImages.length" class="thumb-empty">这一类还没有图片</div>
            </div>
            <p class="hint">点缩略图查看大图；「主图」设为商品首图，编辑可框选裁剪、上传替换或交给 AI 重做。</p>
          </div>

          <div class="pane-form">
            <div class="card">
              <div class="card-head">
                <h4>类目与官方属性</h4>
                <span class="hint">必填 {{ resolvedRequired }}/{{ requiredRules.length }}</span>
              </div>
              <div class="field">
                <label>类目</label>
                <div class="field-body">
                  <el-tag size="small">{{ result?.cid || template?.categoryId || '未选择' }}</el-tag>
                  <span class="hint">{{ template?.categoryPath || '类目来自左侧模板，未绑定时由 AI 自动匹配' }}</span>
                </div>
              </div>
              <div v-if="rulesLoading" class="hint">读取类目官方属性…</div>
              <div v-else-if="!result" class="hint">先做一次 AI 转换，属性下拉会按类目官方规则加载。</div>
              <template v-else>
                <div v-for="rule in rules?.productAttributeRules ?? []" :key="rule.pid" class="field">
                  <label>{{ rule.name }}<span v-if="rule.required" class="required">*</span></label>
                  <div class="field-body">
                    <el-select
                      :model-value="rule.chooseMaxNum && rule.chooseMaxNum > 1 ? attributeModel(rule.pid) : (attributeModel(rule.pid)[0] ?? null)"
                      size="small"
                      clearable
                      filterable
                      :multiple="Boolean(rule.chooseMaxNum && rule.chooseMaxNum > 1)"
                      placeholder="按妙手官方枚举选择"
                      style="width:100%"
                      @change="(value: any) => onAttributeChange(rule.pid, Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])"
                    >
                      <el-option v-for="value in rule.values" :key="value.vid" :label="value.name" :value="value.vid" />
                    </el-select>
                  </div>
                </div>
              </template>
            </div>

            <div class="card">
              <div class="card-head"><h4>SKU</h4><span class="hint">共 {{ skuRows.length }} 个 · 均价 ¥{{ totalPrice }}</span></div>
              <el-table :data="skuRows" size="small" empty-text="AI 转换后生成 SKU" max-height="240">
                <el-table-column label="SKU 图" width="64">
                  <template #default="{ row }">
                    <el-image v-if="row.sku.imgUrl" :src="row.sku.imgUrl" fit="cover" class="sku-img" />
                    <span v-else class="hint">—</span>
                  </template>
                </el-table-column>
                <el-table-column label="规格" min-width="110"><template #default="{ row }"><span class="mono">{{ row.key }}</span></template></el-table-column>
                <el-table-column label="货号" width="120">
                  <template #default="{ row }"><el-input v-model="row.sku.itemNum" size="small" placeholder="货号" /></template>
                </el-table-column>
                <el-table-column label="价格" width="120">
                  <template #default="{ row }">
                    <el-input-number
                      :model-value="Number(row.sku.price) || 0"
                      size="small"
                      :min="0"
                      :precision="2"
                      controls-position="right"
                      @update:model-value="(value: any) => { row.sku.price = Number(value).toFixed(2); manualPriceKeys.add(row.key); }"
                    />
                  </template>
                </el-table-column>
                <el-table-column label="尺寸 cm（长×宽×高）" width="230">
                  <template #default="{ row }">
                    <div class="size-row">
                      <el-input v-model="row.sku.length" size="small" placeholder="长" />
                      <el-input v-model="row.sku.width" size="small" placeholder="宽" />
                      <el-input v-model="row.sku.height" size="small" placeholder="高" />
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="重量 g" width="100">
                  <template #default="{ row }"><el-input v-model="row.sku.weight" size="small" placeholder="重量" /></template>
                </el-table-column>
                <el-table-column label="操作" width="90">
                  <template #default="{ row }"><el-button text type="danger" size="small" @click="removeSku(row.key)">删除</el-button></template>
                </el-table-column>
              </el-table>
              <div class="sku-foot">
                <el-button size="small" @click="addSku">+ 增加 SKU</el-button>
                <el-button size="small" @click="copySkuMeasures">同首个 SKU 尺寸</el-button>
                <el-button size="small" :disabled="!props.template" @click="applyTemplatePrice(true)">按模板重算价格</el-button>
                <span class="hint">模板：{{ template ? `${template.pricing.mode} · 系数 ${template.pricing.coefficient}` : '未选模板' }}</span>
              </div>
            </div>

            <div class="card">
              <div class="card-head"><h4>产地</h4><span class="hint">产地为中国必须填省份</span></div>
              <div class="origin-row">
                <el-select
                  :model-value="originCountryCode"
                  size="small"
                  filterable
                  placeholder="国家/地区"
                  :disabled="!result"
                  @update:model-value="(value: any) => setOrigin({ country: value })"
                >
                  <el-option v-for="country in originCountries" :key="country.code" :label="country.name" :value="country.code" />
                  <el-option v-if="!originCountries.length && originCountryCode" :label="originCountryCode" :value="originCountryCode" />
                </el-select>
                <el-select
                  :model-value="String(result?.productOriginProvince ?? '')"
                  size="small"
                  filterable
                  clearable
                  placeholder="省份"
                  :disabled="!result || !originProvinceOptions.length"
                  @update:model-value="(value: any) => setOrigin({ province: value ?? '' })"
                >
                  <el-option v-for="province in originProvinceOptions" :key="province.code" :label="province.name" :value="province.code" />
                </el-select>
              </div>
            </div>

            <div class="card">
              <div class="card-head"><h4>缺失项</h4><span class="hint">补齐后才允许写入</span></div>
              <div v-if="!result" class="hint">先做一次 AI 转换，缺项会列在这里。</div>
              <template v-else-if="missingFields.length">
                <div class="hint" style="margin-bottom:6px">{{ missingSummaryText }}</div>
                <div v-for="group in missingGroups" :key="group.key" class="missing-group">
                  <div class="missing-group-head">
                    <span class="missing-group-name">{{ group.label }}</span>
                    <span class="missing-group-count">{{ group.fields.length }}</span>
                    <span class="missing-group-hint">{{ group.hint }}</span>
                  </div>
                  <div class="missing-list">
                    <el-tag v-for="field in group.fields" :key="field" type="warning" size="small">{{ missingLabel(field) }}</el-tag>
                  </div>
                </div>
              </template>
              <div v-else class="hint ok">没有缺失项</div>
            </div>
          </div>
        </div>

        <footer class="edit-foot">
          <div class="foot-left">
            <span class="hint">写入目标</span>
            <el-select v-model="writeTarget" size="small" style="width:250px">
              <el-option label="妙手 Temu 全托 · 未发布" value="draft" />
              <el-option label="妙手 Temu 全托 · 写入并发布" value="publish" />
            </el-select>
            <span class="hint">店铺：{{ shops.find((shop) => shop.shopId === props.shopId)?.platformShopName || '未选择' }}</span>
          </div>
          <div class="foot-right">
            <el-button size="small" @click="detailVisible = true">查看完整数据</el-button>
            <el-button type="primary" :loading="writeLoading" @click="openPreview">
              {{ writeTarget === 'publish' ? '确认无误并写入发布' : '确认无误并写入妙手未发布' }}
            </el-button>
          </div>
        </footer>
      </template>
    </section>

    <ImageEditDialog
      v-model="editVisible"
      :image-url="editingImage"
      :ai-config-id="props.imageAiConfigId"
      :default-prompt="props.template?.imagePrompt"
      @replaced="onImageReplaced"
    />

    <PreviewDialog
      v-model="previewVisible"
      :info="result"
      :collected-images="collectedImages"
      :generated-images="generatedImages"
      :sku-images="skuImages"
      :source-title="String(detail?.title ?? '')"
      @confirm="writeToMiaoshou"
      @detail="detailVisible = true"
    />

    <el-dialog v-model="detailVisible" title="完整商品数据" width="900px" append-to-body>
      <pre class="json">{{ JSON.stringify(result ?? detail, null, 2) }}</pre>
    </el-dialog>
  </div>
</template>

<style scoped>
.pw{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;min-height:0}
.pw-list{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.list-head{padding:12px;border-bottom:1px solid var(--el-border-color-lighter);display:flex;flex-direction:column;gap:8px}
.list-title{display:flex;align-items:center;justify-content:space-between;gap:8px}
.list-title h3{margin:0;font-size:13px}
.list-tools{display:flex;gap:8px}
.batch-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:6px;background:var(--el-color-primary-light-9);flex-wrap:nowrap;white-space:nowrap}
.batch-actions{display:flex;gap:4px;align-items:center}
.list-body{flex:1;min-height:0}
.row{display:flex;gap:8px;padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--el-border-color-lighter)}
.row.picked{background:var(--el-color-primary-light-9)}
.row-check{flex:none;margin-top:14px}
.row:hover{background:var(--el-fill-color-light)}
.row.active{background:var(--el-color-primary-light-9);box-shadow:inset 2px 0 0 var(--el-color-primary)}
.row .el-image,.row-placeholder{width:46px;height:46px;border-radius:6px;flex:none;background:var(--el-fill-color-light);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--el-text-color-placeholder)}
.row-main{min-width:0}
.row-title{font-size:12px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.row-meta{font-size:11px;color:var(--el-text-color-placeholder);margin-top:4px}
.list-foot{padding:8px;border-top:1px solid var(--el-border-color-lighter);display:flex;justify-content:center}
.pw-edit{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.editor-bar{display:flex;align-items:center;gap:10px;padding:6px 12px;border-bottom:1px solid var(--el-border-color-lighter);background:var(--el-fill-color-lighter)}
.editor-bar :deep(.el-button){padding:0 4px;height:22px}
.edit-head{display:flex;justify-content:space-between;gap:12px;padding:12px 14px;border-bottom:1px solid var(--el-border-color-lighter)}
.edit-title h3{margin:0;font-size:14px;line-height:1.4}
.tags{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
.edit-actions{display:flex;gap:8px;align-items:flex-start;flex:none}
.edit-body{flex:1;display:grid;grid-template-columns:minmax(300px,1fr) minmax(420px,1.1fr);gap:14px;padding:14px;min-height:0;overflow:auto}
.pane-images{display:flex;flex-direction:column;gap:10px;min-width:0}
.image-tabs :deep(.el-tabs__header){margin-bottom:6px}
.main-image{height:300px;background:var(--el-fill-color-light);border-radius:10px;display:flex;align-items:center;justify-content:center;overflow:hidden}
.main-image .el-image{max-width:100%;max-height:100%}
.main-empty{color:var(--el-text-color-placeholder);font-size:12px}
.thumbs{display:flex;gap:8px;flex-wrap:wrap}
.thumb{position:relative;width:62px}
.thumb .el-image{width:62px;height:62px;border-radius:6px;cursor:pointer;border:2px solid transparent}
.thumb.active .el-image{border-color:var(--el-color-primary)}
.thumb.main::after{content:'主图';position:absolute;top:2px;left:2px;font-size:10px;line-height:1;padding:2px 4px;border-radius:4px;background:var(--el-color-primary);color:#fff}
.thumb-actions{display:flex;justify-content:center}
.thumb-actions :deep(.el-button){padding:0;height:18px;font-size:11px}
.thumb-empty{font-size:12px;color:var(--el-text-color-placeholder)}
.pane-form{display:flex;flex-direction:column;gap:12px;min-width:0}
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.field{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;align-items:center;margin-bottom:8px}
.field label{font-size:12px;color:var(--el-text-color-secondary)}
.field-body{display:flex;align-items:center;gap:8px;min-width:0}
.required{color:var(--el-color-danger);margin-left:2px}
.sku-img{width:32px;height:32px;border-radius:4px}
.size-row{display:flex;gap:4px}
.size-row .el-input{width:64px}
.sku-foot{display:flex;align-items:center;gap:8px;margin-top:8px}
.missing-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.missing-group{margin-bottom:8px}
.missing-group:last-child{margin-bottom:0}
.missing-group-head{display:flex;align-items:baseline;gap:6px}
.missing-group-name{font-size:12px;font-weight:600}
.missing-group-count{font-size:11px;color:var(--el-color-warning);background:var(--el-color-warning-light-9);border-radius:8px;padding:0 5px}
.missing-group-hint{font-size:11px;color:var(--el-text-color-placeholder)}
.origin-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
.edit-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 14px;border-top:1px solid var(--el-border-color-lighter)}
.foot-left,.foot-right{display:flex;align-items:center;gap:10px}
.mono{font-family:ui-monospace,monospace;font-size:11px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
.hint.ok{color:var(--el-color-success)}
.json{max-height:520px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:12px;border-radius:8px;margin:0}
@media(max-width:1280px){.pw{grid-template-columns:260px minmax(0,1fr)}.edit-body{grid-template-columns:1fr}}
</style>
