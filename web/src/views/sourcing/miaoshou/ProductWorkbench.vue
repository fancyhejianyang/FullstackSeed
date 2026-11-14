<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { UploadRequestOptions } from 'element-plus';
import {
  createMiaoshouFullItem,
  getMiaoshouCategoryRules,
  getMiaoshouOriginOptions,
  getMiaoshouPublicDetail,
  publishMiaoshouFullItems,
  transformMiaoshouProduct,
  uploadListingImage,
  type MiaoshouFullItem,
  type MiaoshouOriginCountry,
} from '@/api/sourcing';
import { appendRecord } from './ledgerStore';
import { computePrice } from './pricing';
import { missingSummary } from './labels';
import WorkbenchImagePane from './workbench/WorkbenchImagePane.vue';
import WorkbenchAttributeCard from './workbench/WorkbenchAttributeCard.vue';
import WorkbenchSkuCard from './workbench/WorkbenchSkuCard.vue';
import WorkbenchOriginCard from './workbench/WorkbenchOriginCard.vue';
import WorkbenchMissingCard from './workbench/WorkbenchMissingCard.vue';
import WorkbenchListSection from './workbench/WorkbenchListSection.vue';
import { itemId, rowKey, unwrapData, unwrapPublish } from './workbench/rows';
import { apiErrorText, toastError, retryOnRateLimit } from './workbench/request-utils';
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

const activeRow = ref<MiaoshouFullItem | null>(null);
const listSection = ref<InstanceType<typeof WorkbenchListSection> | null>(null);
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
/** 图片查看位置在面板内部，父组件只在切商品时调 resetView 归零 */
const imagePane = ref<InstanceType<typeof WorkbenchImagePane> | null>(null);
const editingImage = ref('');
const editVisible = ref(false);
const previewVisible = ref(false);
const detailVisible = ref(false);
const writeTarget = ref<'draft' | 'publish'>('draft');
const collectedImages = computed<string[]>(() => {
  const list = (detail.value?.imgUrls ?? []) as string[];
  return Array.isArray(list) ? list.filter(Boolean) : [];
});
const skuImages = computed<string[]>(() => {
  const map = result.value?.skuMap;
  if (!map || typeof map !== 'object') return [];
  return [...new Set(Object.values(map as Record<string, SkuRow>).map((sku) => sku?.imgUrl).filter(Boolean) as string[])];
});
/** 新 SKU 的默认图：主图优先，其次生成图 / 采集图 / SKU 图里随便一张能用的 */
const fallbackSkuImage = computed(() => mainImageUrl.value || generatedImages.value[0] || collectedImages.value[0] || skuImages.value[0] || '');
const mainImageUrl = computed(() => String(result.value?.imgUrls?.[0] ?? ''));
const skuRows = computed<Array<{ key: string; sku: SkuRow }>>(() => {
  const map = result.value?.skuMap;
  if (!map || typeof map !== 'object') return [];
  return Object.entries(map as Record<string, SkuRow>).map(([key, sku]) => ({ key, sku }));
});
const missingFields = computed<string[]>(() => (Array.isArray(result.value?.missingFields) ? (result.value!.missingFields as string[]) : []));
const missingSummaryText = computed(() => missingSummary(missingFields.value));
const totalPrice = computed(() => {
  const prices = skuRows.value.map(({ sku }) => Number(sku.price)).filter((value) => Number.isFinite(value) && value > 0);
  if (!prices.length) return 0;
  return Math.round(prices.reduce((sum, value) => sum + value, 0) / prices.length * 100) / 100;
});


/** 列表里删除了商品：如果右侧正编辑的对象被删，清空编辑区避免继续对着幽灵数据操作 */
function onItemsDeleted(deletedIds: number[]) {
  if (!activeRow.value) return;
  const deleted = new Set(deletedIds);
  const activeId = Number(activeRow.value.collectBoxDetailId ?? activeRow.value.detailId ?? activeRow.value.commonCollectBoxDetailId ?? 0);
  if (deleted.has(activeId) || deleted.has(Number(activeRow.value.commonCollectBoxDetailId ?? 0))) {
    resetProduct();
  }
}

function resetProduct() {
  activeRow.value = null; detail.value = null; result.value = null;
  activeSourceType.value = 'miaoshou';
  rules.value = null; generatedImages.value = []; manualPriceKeys.value = new Set();
  imageTab.value = 'generated'; imagePane.value?.resetView();
}

async function chooseItem(row: MiaoshouFullItem | WorkRow) {
  const workRow = row as WorkRow;
  const isAli1688 = workRow?.kind === 'ali1688';
  activeSourceType.value = isAli1688 ? 'ali1688' : 'miaoshou';
  activeRow.value = row as MiaoshouFullItem;
  result.value = null; generatedImages.value = []; manualPriceKeys.value = new Set(); rules.value = null;
  imageTab.value = 'generated'; imagePane.value?.resetView();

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
  const data = unwrapData(response);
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
    const payload = unwrapData(response);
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

/** 产地字典：国家存 ISO 两位码，省份存妙手地区 ID，都不能手填。 */
const originCountries = ref<MiaoshouOriginCountry[]>([]);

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
  map[key] = { key, itemNum: '', imgUrl: fallbackSkuImage.value || null, price: '', length: '', width: '', height: '', weight: '', netWeight: null };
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
    await listSection.value?.loadItems();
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
  void listSection.value?.loadItems();
});
defineExpose({
  /** 供外层页面刷新列表（与列表组件内部的刷新同一入口） */
  loadItems: () => listSection.value?.loadItems(),
  /** 写入记录「重写」：把历史提交的商品数据装回工作台继续改。 */
  loadFromPayload: (payload: Record<string, any>) => {
    activeRow.value = { title: String(payload?.title ?? '历史记录'), imgUrls: (payload?.imgUrls ?? []) as string[] } as MiaoshouFullItem;
    detail.value = { title: payload?.title ?? '', imgUrls: payload?.imgUrls ?? [] };
    result.value = JSON.parse(JSON.stringify(payload));
    generatedImages.value = [];
    manualPriceKeys.value = new Set();
    imageTab.value = (payload?.imgUrls ?? []).length ? 'collected' : 'generated';
    imagePane.value?.resetView();
    void loadRules(Number(payload?.cid));
    applyTemplatePrice(false);
  },
});
</script>

<template>
  <div class="pw">
    <WorkbenchListSection
      ref="listSection"
      :shops="props.shops"
      :shop-id="props.shopId"
      :active-key="activeRow ? rowKey(activeRow) : null"
      @choose="chooseItem"
      @source-changed="resetProduct"
      @deleted="onItemsDeleted"
    />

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
          <WorkbenchImagePane
            v-model:tab="imageTab"
            ref="imagePane"
            :generated-images="generatedImages"
            :collected-images="collectedImages"
            :sku-images="skuImages"
            :main-image-url="mainImageUrl"
            :can-set-main="Boolean(result)"
            @set-main="setMainImage"
            @edit="openEditor"
          />

          <div class="pane-form">
            <WorkbenchAttributeCard
              :result="result"
              :rules="rules"
              :rules-loading="rulesLoading"
              :template="props.template"
              @change="onAttributeChange"
            />

            <WorkbenchSkuCard
              :sku-rows="skuRows"
              :total-price="totalPrice"
              :template="props.template"
              @add="addSku"
              @remove="removeSku"
              @copy-measures="copySkuMeasures"
              @apply-template-price="applyTemplatePrice"
              @manual-price="(key: string) => manualPriceKeys.add(key)"
            />

            <WorkbenchOriginCard
              :result="result"
              :countries="originCountries"
              @set-origin="setOrigin"
            />

            <WorkbenchMissingCard :has-result="Boolean(result)" :fields="missingFields" />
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
.pw-edit{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.editor-bar{display:flex;align-items:center;gap:10px;padding:6px 12px;border-bottom:1px solid var(--el-border-color-lighter);background:var(--el-fill-color-lighter)}
.editor-bar :deep(.el-button){padding:0 4px;height:22px}
.edit-head{display:flex;justify-content:space-between;gap:12px;padding:12px 14px;border-bottom:1px solid var(--el-border-color-lighter)}
.edit-title h3{margin:0;font-size:14px;line-height:1.4}
.tags{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
.edit-actions{display:flex;gap:8px;align-items:flex-start;flex:none}
.edit-body{flex:1;display:grid;grid-template-columns:minmax(300px,1fr) minmax(420px,1.1fr);gap:14px;padding:14px;min-height:0;overflow:auto}
.pane-form{display:flex;flex-direction:column;gap:12px;min-width:0}
.edit-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 14px;border-top:1px solid var(--el-border-color-lighter)}
.foot-left,.foot-right{display:flex;align-items:center;gap:10px}
.mono{font-family:ui-monospace,monospace;font-size:11px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
.hint.ok{color:var(--el-color-success)}
.json{max-height:520px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:12px;border-radius:8px;margin:0}
@media(max-width:1280px){.pw{grid-template-columns:260px minmax(0,1fr)}.edit-body{grid-template-columns:1fr}}
</style>
