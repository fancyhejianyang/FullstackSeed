<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createMiaoshouFullItem,
  getMiaoshouPublicDetail,
  listCollectedSourcingProducts,
  listMiaoshouFullBoxItems,
  listMiaoshouPublicItems,
  startMiaoshouImageProcessing,
  transformMiaoshouProduct,
  waitForAiMaterialImage,
} from '@/api/sourcing';
import { appendRecord, loadRecords } from './ledgerStore';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import { computePrice } from './pricing';
import { dropResult, resultOf, setResult, setTask, taskOf } from './taskStore';
import type { SkuRow, TemuTemplate, WorkRow, WriteRecord } from './types';
import type { WorkbenchSettings } from './templateStore';
import PreviewDialog from './PreviewDialog.vue';
import {
  deleteCollectedSourcingProduct,
  deleteCollectedSourcingProducts,
  deleteMiaoshouFullItems,
  deleteMiaoshouPublicItems,
  importSourcingExcel,
} from '@/api/sourcing';
import {
  PHASE_TEXT,
  PHASE_TYPE,
  fromMiaoshou,
  fromSourcing,
  parseTime,
  shopName,
  timeText,
} from './workbench/table-rows';
import { apiErrorText, retryOnRateLimit, sleep, toastError } from './workbench/request-utils';

const props = defineProps<{
  shopId?: number;
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>;
  aiConfigId?: number;
  imageAiConfigId?: number;
  template: TemuTemplate | null;
  settings: WorkbenchSettings;
}>();
const emit = defineEmits<{
  (event: 'wrote', record: WriteRecord): void;
  (event: 'edit', row: WorkRow): void;
  (event: 'settings'): void;
  (event: 'records'): void;
}>();

type SourceKey = 'fullBox' | 'noClaimed' | 'ali1688';
const PAGE_SIZES = [20, 50, 100];
const source = ref<SourceKey>('fullBox');
const rows = ref<WorkRow[]>([]);
const loading = ref(false);
const pageNo = ref(1);
const pageSize = ref(50);
const total = ref(0);
const keyword = ref('');
const checked = ref<string[]>([]);
const deleting = ref(false);
const filterPhase = ref<'all' | 'untouched' | 'missing' | 'ready' | 'written' | 'failed'>('all');
const filterImage = ref<'all' | 'has' | 'none'>('all');

const queue = ref<string[]>([]);
const runningSet = ref<Set<string>>(new Set());
const cancelled = new Set<string>();
const writing = ref(false);
const compensating = ref(false);
/** 批量补图产出的图只在内存里，转换时一起送给模型。 */
const extraImages = new Map<string, string[]>();

const previewVisible = ref(false);
const previewKey = ref('');
const previewIndex = ref(0);
const detailVisible = ref(false);
const detailJson = ref('');

const ledger = ref<WriteRecord[]>(loadRecords());
const ledgerByItem = computed(() => {
  const map = new Map<string, WriteRecord>();
  for (const record of ledger.value) {
    const id = String(record.itemKey ?? '');
    if (id && !map.has(id)) map.set(id, record);
  }
  return map;
});

const targetImageCount = computed(() => Math.max(1, Number(props.settings.imageCount) || 6));
const sourceLabel = computed(() => ({ fullBox: '妙手全托箱', noClaimed: '公共采集箱', ali1688: '1688 采集库' })[source.value]);

function resultData(response: any): any { return response?.data?.data ?? response?.data ?? response; }

function imagesOf(row: WorkRow): string[] {
  return row.images;
}
function imageCountOf(row: WorkRow): number {
  return row.images.length + (extraImages.get(row.key)?.length ?? 0);
}

/** 状态优先级：显式任务态 > 写入台账 > 未处理。 */
function phaseOf(row: WorkRow): ReturnType<typeof taskOf>['phase'] {
  const task = taskOf(row.key);
  const phase = task.phase !== 'idle' ? task.phase : (ledgerByItem.value.has(row.key) ? 'written' : 'idle');
  // 转换结果只在内存：刷新后状态还在、结果没了，ready/missing 降级成未处理，
  // 否则点开预览是空数据、点写入也拿不到 payload。
  if ((phase === 'ready' || phase === 'missing') && !resultOf(row.key)) return 'idle';
  return phase;
}

const decoratedRows = computed(() => rows.value.map((row) => ({
  row,
  key: row.key,
  phase: phaseOf(row),
  task: taskOf(row.key),
  images: imageCountOf(row),
  updatedAt: taskOf(row.key).updatedAt || row.updatedAt,
})));

const visibleRows = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  return decoratedRows.value.filter((item) => {
    if (term && !item.row.title.toLowerCase().includes(term) && !String(item.row.id).includes(term)) return false;
    if (filterImage.value === 'has' && item.images <= 0) return false;
    if (filterImage.value === 'none' && item.images > 0) return false;
    if (filterPhase.value === 'all') return true;
    if (filterPhase.value === 'untouched') return item.phase === 'idle';
    if (filterPhase.value === 'missing') return item.phase === 'missing';
    if (filterPhase.value === 'ready') return item.phase === 'ready';
    if (filterPhase.value === 'written') return item.phase === 'written';
    return item.phase === 'failed';
  });
});

const stats = computed(() => {
  const list = decoratedRows.value;
  return {
    all: list.length,
    missing: list.filter((item) => item.phase === 'missing').length,
    ready: list.filter((item) => item.phase === 'ready').length,
    failed: list.filter((item) => item.phase === 'failed').length,
  };
});
const checkedRows = computed(() => decoratedRows.value.filter((item) => checked.value.includes(item.key)));
const checkedReady = computed(() => checkedRows.value.filter((item) => item.phase === 'ready'));

/**
 * 按钮为什么点不了：把「勾选 → AI 转换成功 → 无缺项」这条链路直接说清楚。
 * 只把按钮置灰不给原因，用户只能猜；这里按当前勾选行的真实状态给一句具体提示。
 */
const writeHint = computed(() => {
  if (writing.value) return '正在写入，请稍候';
  if (!checked.value.length) return '先勾选商品再批量写入；刷新列表或切换数据源会清空勾选';
  if (checkedReady.value.length) return '';
  const phases = checkedRows.value.map((item) => item.phase);
  if (phases.every((phase) => phase === 'failed')) {
    return '勾选的商品 AI 转换失败，先看失败原因再重新生成（模型账号欠费或余额不足会直接失败）';
  }
  if (phases.includes('missing')) return '勾选的商品还有缺项，先补齐缺项再写入';
  if (phases.includes('idle')) return '勾选的商品还没做 AI 转换，先点「批量 AI 处理」；转换结果只在当前页面有效，刷新后需重新生成';
  if (phases.every((phase) => phase === 'written')) return '勾选的商品都已写入过妙手';
  return '勾选的商品还没有可写入的转换结果';
});
const busyCount = computed(() => runningSet.value.size + queue.value.length);
const willWrite = computed(() => writing.value);
const imageGap = computed(() => checkedRows.value.reduce((sum, item) => sum + Math.max(0, targetImageCount.value - item.images), 0));
const writtenTotal = computed(() => ledger.value.filter((record) => record.status === 'success').length);

function toggleAll(value: boolean) {
  checked.value = value ? visibleRows.value.map((item) => item.key) : [];
}
function onSelectionChange(selection: Array<{ key: string }>) {
  checked.value = selection.map((item) => item.key);
}

async function loadItems() {
  loading.value = true;
  checked.value = [];
  try {
    if (source.value === 'ali1688') {
      const data = resultData(await listCollectedSourcingProducts({ page: pageNo.value, pageSize: pageSize.value }));
      rows.value = (data?.list ?? []).map(fromSourcing);
      total.value = Number(data?.total ?? rows.value.length);
    } else if (source.value === 'fullBox') {
      const data = resultData(await retryOnRateLimit(() => listMiaoshouFullBoxItems({ pageNo: pageNo.value, pageSize: pageSize.value })));
      rows.value = (data?.detailList ?? data?.list ?? []).map(fromMiaoshou);
      const serverTotal = Number(data?.total ?? data?.totalCount ?? 0);
      total.value = serverTotal || (pageNo.value - 1) * pageSize.value + rows.value.length + (rows.value.length >= pageSize.value ? 1 : 0);
    } else {
      const data = resultData(await retryOnRateLimit(() => listMiaoshouPublicItems({ pageNo: pageNo.value, pageSize: pageSize.value, filter: { tabPaneName: 'noClaimed' } })));
      rows.value = (data?.detailList ?? data?.list ?? data?.records ?? data?.items ?? []).map(fromMiaoshou);
      total.value = Number(data?.total ?? data?.totalCount ?? rows.value.length);
    }
    ledger.value = loadRecords();
  } catch (error) { toastError(error, '获取商品列表失败'); }
  finally { loading.value = false; }
}

/** 删除当前行采集资料：按来源路由到本地采集库或妙手采集箱的删除接口 */
async function removeRow(item: { key: string; row: WorkRow }) {
  const row = item.row;
  const label = String(row.title || `商品 ${row.id}`).slice(0, 30);
  try {
    await ElMessageBox.confirm(`确定删除「${label}」的采集资料吗？删除后不可恢复。`, '删除采集资料', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch { return; }

  try {
    if (row.kind === 'ali1688') {
      // 1688 行的 id 是 offerId，本地删除按采集记录主键（raw.id）
      const recordId = Number(row.raw?.id);
      if (!Number.isInteger(recordId) || recordId <= 0) throw new Error('找不到这条采集记录');
      await deleteCollectedSourcingProduct(recordId);
    } else if (source.value === 'fullBox') {
      const boxId = Number(row.raw?.collectBoxDetailId ?? row.raw?.detailId ?? row.id);
      const response = await retryOnRateLimit(() => deleteMiaoshouFullItems([boxId]));
      assertMiaoshouDeleted(response);
    } else {
      const publicId = Number(row.raw?.commonCollectBoxDetailId ?? row.raw?.detailId ?? row.id);
      const response = await retryOnRateLimit(() => deleteMiaoshouPublicItems([publicId]));
      assertMiaoshouDeleted(response);
    }
    ElMessage.success('已删除');
    rows.value = rows.value.filter((existing) => existing.key !== item.key);
    total.value = Math.max(0, total.value - 1);
  } catch (error) {
    toastError(error, '删除失败，请重试');
  }
}

/** 妙手全托删除按条返回结果：successNum / failNum / errorMap，失败要抛出来而不是当成功 */
function assertMiaoshouDeleted(response: { code?: string; message?: string; data?: unknown } | undefined) {
  if (response?.code !== 'success') throw new Error(response?.message || '妙手返回删除失败');
  const payload = (response.data ?? {}) as { failNum?: number; errorMsg?: string };
  if (payload.failNum) {
    throw new Error(`删除失败 ${payload.failNum} 条：${payload.errorMsg || '商品不存在或已删除'}`);
  }
}

/** 批量删除勾选商品：妙手单次上限 200 条，超过自动分批；按条失败结果聚合反馈 */
async function removeChecked() {
  const targets = checkedRows.value;
  if (!targets.length) { ElMessage.warning('先勾选要删除的商品'); return; }
  const busy = targets.filter((item) => item.phase === 'running' || item.phase === 'queued');
  if (busy.length) { ElMessage.warning(`有 ${busy.length} 个商品正在处理中，请等它们完成或先取消，再删除`); return; }

  try {
    await ElMessageBox.confirm(`确定删除勾选的 ${targets.length} 个商品的采集资料吗？删除后不可恢复。`, '批量删除', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch { return; }

  deleting.value = true;
  let removed = 0;
  let failed = 0;
  const failures: string[] = [];
  try {
    if (source.value === 'ali1688') {
      const recordIds = targets
        .map((item) => Number(item.row.raw?.id))
        .filter((id) => Number.isInteger(id) && id > 0);
      for (let i = 0; i < recordIds.length; i += 500) {
        const response = await deleteCollectedSourcingProducts(recordIds.slice(i, i + 500));
        removed += Number((response as { data?: { removed?: number } })?.data?.removed ?? 0);
      }
    } else {
      const ids = targets.map((item) => Number(
        source.value === 'fullBox'
          ? (item.row.raw?.collectBoxDetailId ?? item.row.raw?.detailId ?? item.row.id)
          : (item.row.raw?.commonCollectBoxDetailId ?? item.row.raw?.detailId ?? item.row.id),
      )).filter((id) => Number.isInteger(id) && id > 0);
      const call = source.value === 'fullBox' ? deleteMiaoshouFullItems : deleteMiaoshouPublicItems;
      for (let i = 0; i < ids.length; i += 200) {
        const batch = ids.slice(i, i + 200);
        const response = await retryOnRateLimit(() => call(batch));
        if (response?.code !== 'success') { failed += batch.length; failures.push(response?.message || '妙手返回删除失败'); continue; }
        const payload = (response.data ?? {}) as { successNum?: number; failNum?: number; errorMap?: Record<string, string>; errorMsg?: string };
        const okCount = payload.failNum ? (payload.successNum ?? batch.length - payload.failNum) : batch.length;
        removed += okCount;
        failed += payload.failNum ?? 0;
        if (payload.failNum && payload.errorMap) failures.push(...Object.entries(payload.errorMap).map(([id, reason]) => `${id}: ${reason}`));
      }
    }
    if (removed) {
      const removedKeys = new Set(
        removed === targets.length ? targets.map((item) => item.key) : [],
      );
      if (removedKeys.size) rows.value = rows.value.filter((existing) => !removedKeys.has(existing.key));
      total.value = Math.max(0, total.value - removed);
    }
    if (failed) {
      ElMessage.warning({
        message: `删除完成：成功 ${removed} 个，失败 ${failed} 个${failures.length ? `（${failures.slice(0, 3).join('；')}${failures.length > 3 ? ' …' : ''}）` : ''}`,
        duration: 8000,
      });
    } else {
      ElMessage.success(`已删除 ${removed} 个商品`);
    }
    if (removed) await loadItems();
  } catch (error) {
    toastError(error, '批量删除失败，请重试');
  } finally {
    deleting.value = false;
  }
}

function switchSource() {
  pageNo.value = 1;
  void loadItems();
}

const importing = ref(false);

/** Excel 批量导入 1688 采集库：列名不固定（后端按别名识别表头） */
async function importExcel(file: File) {
  importing.value = true;
  try {
    const result = await importSourcingExcel(file);
    ElMessage.success(`导入完成：写入 ${result.saved} 条${result.skipped ? `，跳过 ${result.skipped} 条` : ''}`);
    if (result.errors?.length) {
      void ElMessageBox.alert(
        result.errors.map((item) => `第 ${item.row} 行：${item.reason}`).join('<br/>'),
        '部分行没有导入',
        { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' },
      );
    }
    pageNo.value = 1;
    await loadItems();
  } catch (error) {
    toastError(error, 'Excel 导入失败');
  } finally {
    importing.value = false;
  }
}

/** 妙手行按需拉详情；1688 行的货源资料采集时就存下来了，直接用。 */
async function fetchDetail(row: WorkRow): Promise<Record<string, any>> {
  if (row.kind === 'ali1688') return row.payload ?? row.raw.productData ?? row.raw;
  if (!row.id) return row.raw;
  const data = resultData(await retryOnRateLimit(() => getMiaoshouPublicDetail({ commonCollectBoxDetailId: row.id })));
  const box = data?.editCommonCollectBoxDetail;
  const item = Array.isArray(box) ? box[0] : box;
  if (item && typeof item === 'object') return (item.siteCollectItemInfo ?? item) as Record<string, any>;
  if (data?.siteCollectItemInfo) return data.siteCollectItemInfo as Record<string, any>;
  return (data && typeof data === 'object' ? data : row.raw) as Record<string, any>;
}

function unwrapTransform(response: any): Record<string, any> {
  const body = (response as any)?.data ?? response;
  return (body?.siteCollectItemInfo ?? (response as any)?.siteCollectItemInfo ?? body ?? {}) as Record<string, any>;
}

class CancelledError extends Error {}

/** 配置类错误会让整批都失败，没必要继续烧时间。 */
function isFatal(message: string): boolean {
  return /AI 配置|配置 ID|未找到可用|未启用/.test(message) && !/识别图片/.test(message);
}
/** 当前模型没配视觉接口时，降级成纯文本转换，比整批失败有用。 */
function isVisionMissing(message: string): boolean {
  return /识别图片|识图|视觉|vision/i.test(message);
}

/** 行级 AI 转换：取资料 → 送模型 → 落状态。失败不阻断队列，其余行继续跑。 */
async function runOne(key: string) {
  const row = rows.value.find((item) => item.key === key);
  if (!row) return;
  if (cancelled.has(key)) {
    cancelled.delete(key);
    setTask(key, { phase: 'idle', progress: 0, message: undefined });
    return;
  }
  runningSet.value = new Set([...runningSet.value, key]);
  setTask(key, { phase: 'running', progress: 12, message: undefined, missing: undefined });
  try {
    if (!props.aiConfigId) throw new Error('请先在系统设置里填写内容创作 AI 配置');
    const detail = await fetchDetail(row);
    if (cancelled.has(key)) throw new CancelledError();
    setTask(key, { phase: 'running', progress: 45 });
    const images = [...(extraImages.get(key) ?? []), ...imagesOf(row)].slice(0, 8);
    const base = {
      aiConfigId: props.aiConfigId,
      shopId: props.shopId,
      sourceData: detail,
      sourceType: row.kind === 'ali1688' ? ('ali1688' as const) : ('miaoshou' as const),
      categoryId: props.template?.categoryId || undefined,
      titleRule: props.template?.titleRule || undefined,
      titleLength: props.settings.titleLength,
      originCountry: props.template?.originCountry || undefined,
      originProvince: props.template?.originProvince || undefined,
      selectedPids: props.template?.selectedPids?.length ? props.template.selectedPids : undefined,
      attributeDefaults: props.template?.attributeDefaults?.length ? props.template.attributeDefaults : undefined,
      // 模板默认包装尺寸重量：货源没写尺寸重量时由服务端兜底，并记进 defaultedFields
      defaultPackage: props.template?.defaultPackage,
    };
    let response: any;
    let degraded = false;
    try {
      response = await transformMiaoshouProduct({ ...base, imageUrls: images });
    } catch (error) {
      const text = apiErrorText(error);
      if (!isVisionMissing(text) || !images.length) throw error;
      setTask(key, { phase: 'running', progress: 60, message: '模型不支持识图，正在按文本资料重试' });
      response = await transformMiaoshouProduct({ ...base, imageUrls: [] });
      degraded = true;
    }
    if (cancelled.has(key)) throw new CancelledError();
    const info = unwrapTransform(response);
    if (props.shopId) {
      const site = props.shops.find((shop) => Number(shop.shopId) === Number(props.shopId))?.site;
      info.collectBoxDetailShopList = [{ shopId: props.shopId, ...(site ? { site } : {}) }];
    }
    applyTemplatePrice(info);
    setResult(key, info);
    const missing = Array.isArray(info.missingFields) ? (info.missingFields as string[]) : [];
    setTask(key, {
      phase: missing.length ? 'missing' : 'ready',
      progress: 100,
      missing,
      message: degraded ? '模型不支持识图，已按文本资料转换，建议核对图片相关属性' : undefined,
    });
  } catch (error) {
    if (error instanceof CancelledError) { setTask(key, { phase: 'idle', progress: 0, message: undefined }); return; }
    const message = apiErrorText(error) || 'AI 转换失败';
    setTask(key, { phase: 'failed', progress: 100, message });
    if (isFatal(message) && queue.value.length) {
      const rest = [...queue.value];
      queue.value = [];
      for (const item of rest) setTask(item, { phase: 'idle', progress: 0, message: undefined });
      ElMessage.error({ message: `已停止队列：${message}`, duration: 8000 });
    }
  } finally {
    const next = new Set(runningSet.value);
    next.delete(key);
    runningSet.value = next;
  }
}

/** 模板价格：只在转换完成时算一次，用户后面手改的价不再覆盖。 */
function applyTemplatePrice(info: Record<string, any>) {
  if (!props.template || !info?.skuMap) return;
  const map = info.skuMap as Record<string, SkuRow>;
  // 模型按约定把 price 填 0 交给人工补，这时要用货源价（info.price）当基数，
  // 否则 0 会被当成"没有采集价"整批跳过，价格永远是 0。
  const sourcePrice = Number(info.price) || 0;
  for (const sku of Object.values(map)) {
    const own = Number(sku?.price);
    const collect = Number.isFinite(own) && own > 0 ? own : sourcePrice;
    if (collect <= 0) continue;
    sku.price = computePrice(collect, props.template.pricing).toFixed(2);
  }
}

let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  const concurrency = Math.max(1, Math.min(4, Number(props.settings.concurrency) || 2));
  try {
    while (queue.value.length) {
      const batch = queue.value.splice(0, concurrency);
      await Promise.all(batch.map((key) => runOne(key)));
    }
  } finally {
    pumping = false;
  }
}

function enqueue(keys: string[]) {
  const fresh = keys.filter((key) => !runningSet.value.has(key) && !queue.value.includes(key));
  if (!fresh.length) return;
  for (const key of fresh) setTask(key, { phase: 'queued', progress: 0, message: undefined });
  queue.value = [...queue.value, ...fresh];
  void pump();
}

function queueChecked() {
  if (!checked.value.length) { ElMessage.warning('先勾选要处理的商品'); return; }
  if (!props.aiConfigId) { ElMessage.warning('请先在系统设置里填写内容创作 AI 配置'); return; }
  enqueue(checked.value);
  ElMessage.success(`已加入处理队列：${checked.value.length} 个商品，处理完会自动继续下一个`);
}

function cancelOne(key: string) {
  if (queue.value.includes(key)) {
    queue.value = queue.value.filter((item) => item !== key);
    setTask(key, { phase: 'idle', progress: 0, message: undefined });
    return;
  }
  cancelled.add(key);
  ElMessage.info('已取消，当前这次调用会在返回后丢弃结果');
}

function cancelAll() {
  for (const key of queue.value) setTask(key, { phase: 'idle', progress: 0, message: undefined });
  queue.value = [];
  for (const key of runningSet.value) cancelled.add(key);
}

/** 批量补图：拿采集首图送图生图，产出图和原图一起留作题图。 */
async function compensateImages() {
  const targets = checkedRows.value.filter((item) => item.images < targetImageCount.value);
  if (!targets.length) { ElMessage.warning(`选中的商品题图都已满 ${targetImageCount.value} 张`); return; }
  if (!props.imageAiConfigId) { ElMessage.warning('请先在系统设置里填写图片生成 AI 配置'); return; }
  compensating.value = true;
  let done = 0;
  const failures: string[] = [];
  try {
    for (const item of targets) {
      const cover = imagesOf(item.row)[0];
      if (!cover) { failures.push(`${item.row.title.slice(0, 14)}：没有采集图`); continue; }
      try {
        const started = await startMiaoshouImageProcessing({
          imageUrl: cover,
          aiConfigId: props.imageAiConfigId,
          prompt: props.template?.imagePrompt || '保留商品外观、颜色、材质和结构，只优化背景与光线，让商品更干净突出，不添加配件、文字、水印。',
        });
        const url = await waitForAiMaterialImage(started.materialId);
        if (!url) throw new Error('图片任务没有返回结果');
        const list = extraImages.get(item.key) ?? [];
        extraImages.set(item.key, [url, ...list]);
        const info = resultOf(item.key);
        if (info) info.imgUrls = [url, ...(Array.isArray(info.imgUrls) ? info.imgUrls : [])].slice(0, 8);
        done += 1;
        await sleep(1200);
      } catch (error) {
        failures.push(`${item.row.title.slice(0, 14)}：${apiErrorText(error) || '补图失败'}`);
      }
    }
    if (done) ElMessage.success(`补图 ${done} 张${failures.length ? `，${failures.length} 个失败` : ''}`);
    if (failures.length) ElMessage.warning({ message: failures.slice(0, 3).join('；'), duration: 8000 });
    // 计数依赖 extraImages（非响应式 Map），补完手动触发一次重算
    rows.value = [...rows.value];
  } finally { compensating.value = false; }
}

/** 批量写入未发布：只写 ready 的行，缺项的让人先去补齐，不硬塞。 */
async function writeChecked(keys?: string[]) {
  const list = (keys ? decoratedRows.value.filter((item) => keys.includes(item.key)) : checkedReady.value).filter((item) => item.phase === 'ready');
  if (!list.length) { ElMessage.warning('没有可写入的商品：需要先 AI 转换且缺项已补齐'); return; }
  if (!props.shopId) { ElMessage.warning('请先在系统设置里选择写入店铺'); return; }
  writing.value = true;
  let success = 0;
  const failures: string[] = [];
  try {
    for (const item of list) {
      const info = resultOf(item.key);
      if (!info) { failures.push(`${item.row.title.slice(0, 14)}：转换结果已失效，请重新生成`); continue; }
      try {
        // 同一条商品在写入成功前复用同一个幂等键：超时重试不会在妙手生成重复商品
        const idempotencyKey = idempotencyKeyFor('miaoshou-create', item.key);
        const response = await createMiaoshouFullItem({ siteCollectItemInfo: info }, { idempotencyKey });
        releaseIdempotencyKey('miaoshou-create', item.key);
        const detailId = Number((response as any)?.detailId ?? (response as any)?.data?.detailId ?? 0) || null;
        const record: WriteRecord = {
          id: `wr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          itemKey: item.key,
          title: String(info.title ?? '未命名商品'),
          cover: String(info.imgUrls?.[0] ?? ''),
          at: Date.now(),
          status: 'success',
          target: item.row.kind === 'ali1688' ? '妙手 Temu 全托 · 1688 采集' : '妙手 Temu 全托 · 未发布',
          cid: String(info.cid ?? ''),
          generatedImages: extraImages.get(item.key)?.length ?? 0,
          collectedImages: imagesOf(item.row).length,
          shopId: props.shopId,
          publishStatus: 'none',
          detailId,
          payload: JSON.parse(JSON.stringify(info)),
        };
        appendRecord(record);
        ledger.value = loadRecords();
        setTask(item.key, { phase: 'written', progress: 100, message: undefined });
        success += 1;
        emit('wrote', record);
        await sleep(1200);
      } catch (error) {
        const message = apiErrorText(error) || '写入失败';
        failures.push(`${item.row.title.slice(0, 14)}：${message}`);
        setTask(item.key, { phase: 'failed', progress: 100, message });
      }
    }
    if (success) ElMessage.success(`${success} 个商品已写入妙手全托采集箱（未发布）`);
    if (failures.length) ElMessage.warning({ message: `${failures.length} 个未写入：${failures.slice(0, 2).join('；')}`, duration: 8000 });
  } finally { writing.value = false; }
}

const previewRow = computed<WorkRow | null>(() => rows.value.find((row) => row.key === previewKey.value) ?? null);
const previewPhase = computed(() => (previewRow.value ? phaseOf(previewRow.value) : 'idle'));
const previewConfirmText = computed(() => {
  if (previewPhase.value === 'ready') return '确认无误并写入妙手未发布';
  if (previewPhase.value === 'missing') return '还差几项，去编辑页补齐';
  if (previewPhase.value === 'failed') return '处理失败，先重试';
  return '请先做 AI 处理';
});

function openPreview(row: WorkRow, index: number) {
  previewKey.value = row.key;
  previewIndex.value = index;
  previewVisible.value = true;
}
function stepPreview(delta: number) {
  const list = visibleRows.value;
  if (!list.length) return;
  const next = (previewIndex.value + delta + list.length) % list.length;
  previewIndex.value = next;
  previewKey.value = list[next].key;
}
function previewPayload(): Record<string, any> | null {
  return previewRow.value ? resultOf(previewRow.value.key) : null;
}
/** 预览里发现还没转换时，直接把人送进处理队列，不用退回列表再勾选。 */
function startPreviewProcess() {
  const key = previewRow.value?.key;
  if (!key) return;
  previewVisible.value = false;
  enqueue([key]);
}
function openJson(row: WorkRow) {
  const info = resultOf(row.key);
  detailJson.value = JSON.stringify(info ?? row.raw, null, 2);
  detailVisible.value = true;
}
/** 预览里的「打开完整详情」= 进单商品编辑页，那里能改属性、SKU、图片与价格 */
function openEditorFromPreview() {
  if (!previewRow.value) return;
  previewVisible.value = false;
  emit('edit', previewRow.value);
}

function rowPlatform(row: WorkRow): string {
  if (row.kind === 'ali1688') return '1688';
  const hit = props.shops.find((shop) => Number(shop.shopId) === Number(props.shopId));
  return hit?.siteName || 'Temu';
}

watch(() => props.settings.imageCount, () => { rows.value = [...rows.value]; });
onMounted(() => { void loadItems(); });
defineExpose({ loadItems });
</script>

<template>
  <div class="pt">
    <div v-if="busyCount" class="pt-notice">
      <span class="dot" />
      当前还有 {{ busyCount }} 个商品在{{ willWrite ? '写入' : '生成' }}中，新加入的任务会排队，前一个完成后自动继续。
      <el-button text size="small" type="primary" @click="cancelAll">全部取消</el-button>
    </div>

    <header class="pt-toolbar">
      <div class="tool-left">
        <el-input v-model="keyword" size="small" placeholder="商品名称 / ID" clearable class="search" />
        <el-select v-model="source" size="small" class="source" @change="switchSource">
          <el-option label="妙手全托箱" value="fullBox" />
          <el-option label="公共采集箱 · 未认领" value="noClaimed" />
          <el-option label="1688 采集库" value="ali1688" />
        </el-select>
        <el-popover placement="bottom-start" :width="260" trigger="click">
          <template #reference>
            <el-button size="small">更多筛选<span v-if="filterPhase !== 'all' || filterImage !== 'all'" class="filter-dot" /></el-button>
          </template>
          <div class="filter-panel">
            <label>处理状态
              <el-select v-model="filterPhase" size="small">
                <el-option label="全部" value="all" />
                <el-option label="未处理" value="untouched" />
                <el-option label="待补齐" value="missing" />
                <el-option label="可写入" value="ready" />
                <el-option label="已写入" value="written" />
                <el-option label="处理失败" value="failed" />
              </el-select>
            </label>
            <label>题图
              <el-select v-model="filterImage" size="small">
                <el-option label="全部" value="all" />
                <el-option label="有题图" value="has" />
                <el-option label="无题图" value="none" />
              </el-select>
            </label>
            <el-button size="small" text type="primary" @click="filterPhase = 'all'; filterImage = 'all'">重置筛选</el-button>
          </div>
        </el-popover>
        <el-button size="small" :loading="loading" @click="loadItems">{{ source === 'ali1688' ? '刷新采集库' : '检查新采集' }}</el-button>
        <el-upload
          v-if="source === 'ali1688'"
          :show-file-list="false"
          accept=".xlsx"
          :http-request="(options: any) => importExcel(options.file as File)"
        >
          <el-button size="small" :loading="importing">Excel 导入</el-button>
        </el-upload>
      </div>
      <div class="tool-right">
        <el-button size="small" @click="emit('settings')">上架与自动化设置</el-button>
        <el-button size="small" type="primary" :disabled="!checked.length" :loading="busyCount > 0" @click="queueChecked">
          批量 AI 处理 {{ checked.length || '' }}
        </el-button>
        <el-button size="small" :disabled="!checked.length" :loading="compensating" @click="compensateImages">
          批量补图 {{ imageGap || '' }} 张
        </el-button>
        <el-tooltip :content="writeHint" placement="top" :disabled="!writeHint">
          <span class="hint-wrap">
            <el-button size="small" type="success" :disabled="!checkedReady.length" :loading="writing" @click="writeChecked()">
              批量写入未发布 {{ checkedReady.length || '' }}
            </el-button>
          </span>
        </el-tooltip>
        <el-button size="small" type="danger" plain :disabled="!checked.length" :loading="deleting" @click="removeChecked">
          批量删除 {{ checked.length || '' }}
        </el-button>
      </div>
    </header>

    <div class="pt-stats">
      <button class="stat" :class="{ active: filterPhase === 'all' }" @click="filterPhase = 'all'">
        <span class="num">{{ stats.all }}</span><span class="lbl">本页商品</span>
      </button>
      <button class="stat warn" :class="{ active: filterPhase === 'missing' }" @click="filterPhase = filterPhase === 'missing' ? 'all' : 'missing'">
        <span class="num">{{ stats.missing }}</span><span class="lbl">待补齐</span>
      </button>
      <button class="stat ok" :class="{ active: filterPhase === 'ready' }" @click="filterPhase = filterPhase === 'ready' ? 'all' : 'ready'">
        <span class="num">{{ stats.ready }}</span><span class="lbl">可写入</span>
      </button>
      <button class="stat bad" :class="{ active: filterPhase === 'failed' }" @click="filterPhase = filterPhase === 'failed' ? 'all' : 'failed'">
        <span class="num">{{ stats.failed }}</span><span class="lbl">处理失败</span>
      </button>
    </div>

    <div class="pt-table" v-loading="loading">
      <el-table :data="visibleRows" row-key="key" size="small" height="100%" @selection-change="onSelectionChange">
        <el-table-column type="selection" width="42" :selectable="() => true" />
        <el-table-column label="商品" min-width="300">
          <template #header>
            <div class="head-with-check">
              <el-checkbox
                :model-value="checked.length > 0 && checked.length === visibleRows.length"
                :indeterminate="checked.length > 0 && checked.length < visibleRows.length"
                @change="(value: any) => toggleAll(Boolean(value))"
              />
              <span>商品</span>
            </div>
          </template>
          <template #default="{ row: item }">
            <div class="cell-product">
              <el-image
                v-if="imagesOf(item.row)[0]"
                :src="imagesOf(item.row)[0]"
                fit="cover"
                class="cover"
                @click="openPreview(item.row, visibleRows.findIndex((hit) => hit.key === item.key))"
              />
              <div v-else class="cover empty">无图</div>
              <div class="meta">
                <div class="title" :title="item.row.title">{{ item.row.title }}</div>
                <div class="sub">
                  <span class="platform" :class="{ ali: item.row.kind === 'ali1688' }">{{ rowPlatform(item.row) }}</span>
                  <span>采集 {{ timeText(item.updatedAt) }}</span>
                  <span v-if="item.images === 0" class="warn-text">· 无商品图，需重新采集</span>
                  <span v-else-if="item.row.kind === 'ali1688'" class="warn-text">· 写入时挂当前店铺</span>
                  <span v-else-if="item.row.shopIds.length">· {{ item.row.shopIds.map(shopName).join('、') }}</span>
                </div>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="图片" width="106">
          <template #default="{ row: item }">
            <div class="cell-images">
              <span class="count">题图 {{ item.images }} 张</span>
              <span class="sub">目标 {{ targetImageCount }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="处理状态" width="190">
          <template #default="{ row: item }">
            <div class="cell-state">
              <div class="state-head">
                <span class="badge" :class="PHASE_TYPE[item.phase]">{{ PHASE_TEXT[item.phase] }}</span>
                <span v-if="item.phase === 'running'" class="pct">{{ item.task.progress }}%</span>
                <span v-else-if="item.phase === 'missing'" class="pct">{{ item.task.missing?.length ?? 0 }} 项</span>
              </div>
              <el-progress
                v-if="['running', 'queued', 'ready', 'missing', 'written'].includes(item.phase)"
                :percentage="item.task.progress || (item.phase === 'queued' ? 4 : 0)"
                :stroke-width="4"
                :show-text="false"
                :status="item.phase === 'missing' ? 'warning' : item.phase === 'ready' || item.phase === 'written' ? 'success' : undefined"
              />
              <div v-if="item.phase === 'failed'" class="state-msg" :title="item.task.message">{{ item.task.message }}</div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="112">
          <template #default="{ row: item }"><span class="sub">{{ timeText(item.updatedAt) }}</span></template>
        </el-table-column>
        <el-table-column label="操作" width="228" fixed="right">
          <template #default="{ row: item, $index }">
            <div class="cell-actions">
              <template v-if="item.phase === 'running' || item.phase === 'queued'">
                <el-button text size="small" @click="openPreview(item.row, $index)">查看</el-button>
                <el-button text size="small" type="danger" @click="cancelOne(item.key)">取消</el-button>
              </template>
              <template v-else-if="item.phase === 'ready'">
                <el-button text size="small" type="primary" :loading="writing" @click="writeChecked([item.key])">写入妙手</el-button>
                <el-button text size="small" @click="openPreview(item.row, $index)">查看</el-button>
              </template>
              <template v-else-if="item.phase === 'missing'">
                <el-button text size="small" type="primary" @click="openPreview(item.row, $index)">去补齐</el-button>
                <el-button text size="small" @click="emit('edit', item.row)">编辑</el-button>
              </template>
              <template v-else-if="item.phase === 'failed'">
                <el-button text size="small" type="primary" @click="enqueue([item.key])">重试</el-button>
                <el-button text size="small" @click="openPreview(item.row, $index)">查看</el-button>
              </template>
              <template v-else-if="item.phase === 'written'">
                <el-button v-if="item.row.kind === 'miaoshou'" text size="small" @click="emit('edit', item.row)">查看</el-button>
                <el-button text size="small" @click="openJson(item.row)">数据</el-button>
              </template>
              <template v-else>
                <el-button text size="small" type="primary" @click="enqueue([item.key])">AI 处理</el-button>
                <el-button text size="small" @click="openPreview(item.row, $index)">查看</el-button>
              </template>
              <el-button
                v-if="item.phase !== 'running' && item.phase !== 'queued'"
                text
                size="small"
                type="danger"
                class="row-delete"
                @click="removeRow(item)"
                >删除</el-button
              >
            </div>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty :description="source === 'ali1688' ? '1688 采集库还是空的，先用插件或选品页采集商品' : source === 'fullBox' ? '全托采集箱暂无商品，先去妙手采集' : '公共箱没有未认领商品'" :image-size="70" />
        </template>
      </el-table>
    </div>

    <footer class="pt-foot">
      <div class="foot-left">
        <span>当前来源 <b>{{ sourceLabel }}</b></span>
        <span>本页 <b>{{ visibleRows.length }}</b> 条</span>
        <span>已写入 <b>{{ writtenTotal }}</b> 条</span>
        <el-button text size="small" type="primary" @click="emit('records')">已写入记录</el-button>
      </div>
      <el-pagination
        v-model:current-page="pageNo"
        v-model:page-size="pageSize"
        :page-sizes="PAGE_SIZES"
        :total="total"
        size="small"
        layout="prev, pager, next, sizes, jumper"
        @current-change="loadItems"
        @size-change="pageNo = 1; loadItems()"
      />
    </footer>

    <PreviewDialog
      v-model="previewVisible"
      :info="previewPayload()"
      :collected-images="previewRow ? imagesOf(previewRow) : []"
      :generated-images="previewRow ? (extraImages.get(previewRow.key) ?? []) : []"
      :sku-images="[]"
      :source-title="previewRow?.title ?? ''"
      :ordinal="previewIndex + 1"
      :total-count="visibleRows.length"
      :confirm-disabled="previewPhase !== 'ready'"
      :confirm-text="previewConfirmText"
      :show-process="previewPhase === 'idle' || previewPhase === 'failed'"
      @confirm="previewRow && writeChecked([previewRow.key])"
      @process="startPreviewProcess"
      @detail="openEditorFromPreview"
      @prev="stepPreview(-1)"
      @next="stepPreview(1)"
    />

    <el-dialog v-model="detailVisible" title="完整商品数据" width="900px" append-to-body>
      <pre class="json">{{ detailJson }}</pre>
    </el-dialog>
  </div>
</template>

<style scoped>
.pt{display:flex;flex-direction:column;gap:10px;min-height:0;height:100%}
.pt-notice{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--el-color-primary);background:var(--el-color-primary-light-9);border:1px solid var(--el-color-primary-light-7);border-radius:8px;padding:7px 12px}
.pt-notice .dot{width:6px;height:6px;border-radius:50%;background:var(--el-color-primary);flex:none;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.25}}
.pt-toolbar{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.tool-left,.tool-right{display:flex;align-items:center;gap:8px}
.hint-wrap{display:inline-flex}
.search{width:200px}
.source{width:186px}
.filter-dot{display:inline-block;width:5px;height:5px;border-radius:50%;background:var(--el-color-primary);margin-left:5px;vertical-align:middle}
.filter-panel{display:flex;flex-direction:column;gap:10px}
.filter-panel label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--el-text-color-secondary)}
.pt-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.stat{display:flex;align-items:baseline;gap:8px;border:1px solid var(--el-border-color-lighter);background:var(--el-bg-color);border-radius:10px;padding:10px 14px;cursor:pointer;text-align:left;transition:border-color .15s,background .15s}
.stat:hover{border-color:var(--el-color-primary-light-5)}
.stat.active{border-color:var(--el-color-primary);background:var(--el-color-primary-light-9)}
.stat .num{font-size:20px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums;color:var(--el-text-color-primary)}
.stat .lbl{font-size:12px;color:var(--el-text-color-secondary)}
.stat.warn .num{color:var(--el-color-warning)}
.stat.ok .num{color:var(--el-color-success)}
.stat.bad .num{color:var(--el-color-danger)}
.pt-table{flex:1;min-height:0;border:1px solid var(--el-border-color-lighter);border-radius:10px;overflow:hidden;background:var(--el-bg-color)}
.pt-table :deep(.el-table__inner-wrapper){height:100%}
.head-with-check{display:flex;align-items:center;gap:6px}
.cell-product{display:flex;gap:10px;align-items:flex-start;min-width:0}
.cover{width:48px;height:48px;border-radius:6px;flex:none;cursor:pointer;background:var(--el-fill-color-light)}
.cover.empty{display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--el-text-color-placeholder)}
.meta{min-width:0}
.title{font-size:12.5px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sub{font-size:11px;color:var(--el-text-color-placeholder);margin-top:3px}
.platform{display:inline-block;font-size:10px;padding:0 5px;border-radius:3px;background:var(--el-color-warning-light-9);color:var(--el-color-warning);margin-right:5px}
.platform.ali{background:var(--el-color-primary-light-9);color:var(--el-color-primary)}
.warn-text{color:var(--el-color-warning)}
.cell-images{display:flex;flex-direction:column;gap:2px}
.cell-images .count{font-size:12px;font-variant-numeric:tabular-nums}
.cell-state{display:flex;flex-direction:column;gap:5px}
.state-head{display:flex;align-items:center;gap:6px}
.badge{font-size:11px;line-height:1.6;padding:1px 7px;border-radius:4px;border:1px solid transparent;white-space:nowrap}
.badge.info{background:var(--el-fill-color);color:var(--el-text-color-secondary)}
.badge.primary{background:var(--el-color-primary-light-9);color:var(--el-color-primary)}
.badge.success{background:var(--el-color-success-light-9);color:var(--el-color-success)}
.badge.warning{background:var(--el-color-warning-light-9);color:var(--el-color-warning)}
.badge.danger{background:var(--el-color-danger-light-9);color:var(--el-color-danger)}
.pct{font-size:11px;color:var(--el-text-color-placeholder);font-variant-numeric:tabular-nums}
.state-msg{font-size:11px;color:var(--el-color-danger);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cell-actions{display:flex;gap:2px;flex-wrap:nowrap}
.cell-actions :deep(.el-button){padding:2px 4px;height:22px;font-size:12px}
.pt-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.foot-left{display:flex;align-items:center;gap:12px;font-size:12px;color:var(--el-text-color-secondary)}
.foot-left b{color:var(--el-text-color-primary)}
.json{max-height:520px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:12px;border-radius:8px;margin:0}
@media(max-width:1280px){.pt-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
