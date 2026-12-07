<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  autofillMiaoshouTemplates,
  createMiaoshouFullItem,
  getMiaoshouPublicDetail,
  listCollectedSourcingProducts,
  listMiaoshouFullBoxItems,
  listMiaoshouPublicItems,
  matchMiaoshouTemplates,
  annotateMiaoshouSize,
  startMiaoshouImageProcessing,
  transformMiaoshouProduct,
  waitForAiMaterialImage,
  type MiaoshouGeneratedTemplate,
  type MiaoshouTemplateMatch,
  type MiaoshouTemplateMatchInput,
} from '@/api/sourcing';
import { appendRecord, loadRecords } from './ledgerStore';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import { computePrice } from './pricing';
import { dropResult, generatedImagesOf, hydrateResults, resultOf, setGeneratedImages, setResult, setTask, taskOf } from './taskStore';
import { collectDetailImages } from './workbench/detail-images';
import { buildCollectedFactsPrompt } from './workbench/image-facts';
import { isLifestyleShot, LIFESTYLE_TAIL } from './workbench/shot-plan';
import { is1688SuitePrompt } from './workbench/carousel-presets';
import type { SkuRow, TemuTemplate, WorkRow, WriteRecord } from './types';
import type { WorkbenchSettings } from './templateStore';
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
  /** 模板库全集：自动匹配要按 id 把结果还原成模板 */
  templates: TemuTemplate[];
  settings: WorkbenchSettings;
}>();
const emit = defineEmits<{
  (event: 'wrote', record: WriteRecord): void;
  (event: 'edit', row: WorkRow): void;
  (event: 'settings'): void;
  (event: 'records'): void;
  (event: 'patch-settings', patch: Partial<WorkbenchSettings>): void;
  (event: 'templates-changed'): void;
}>();

type SourceKey = 'fullBox' | 'noClaimed' | 'claimed' | 'ali1688';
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
/**
 * 批量补图产出的图：存在 taskStore 里而不是组件内，
 * 否则从「商品处理」切到「单商品编辑」再回来，列表重新挂载就把生成图全丢了。
 */
const extraImages = {
  get: (key: string) => generatedImagesOf(key),
  set: (key: string, urls: string[]) => setGeneratedImages(key, urls),
};

/**
 * 每行自动匹配到的模板（key → 匹配结果）。
 *
 * 之前全批共用「当前模板」的 categoryId，所有商品都被塞进同一个类目；
 * 这里按商品标题/类目判定各自该用哪套模板，转换时用命中的那一套。
 * 结果只存内存：模板库改了以后重新匹配才有意义，缓存反而会误导。
 */
const templateMatches = ref<Map<string, MiaoshouTemplateMatch>>(new Map());
const matching = ref(false);
/** AI 刚生成/复用的模板先存本地：转换要立刻用，不能等父组件的模板列表刷新回来 */
const generatedTemplates = ref<Map<string, TemuTemplate>>(new Map());
const autoMatchEnabled = computed(() => props.settings.autoMatchTemplate !== false);
/** 模板库覆盖不到时是否让 AI 现造一套；关掉就只有「匹配」没有「新建」 */
const autoCreateEnabled = computed(() => props.settings.autoCreateTemplate !== false);

const detailVisible = ref(false);
const detailJson = ref('');

/**
 * 处理耗时秒表。
 *
 * AI 转换的进度是阶段估算（取详情 45% → 模型生成 100%），模型生成期间百分比不动。
 * 单次生成可能 2~3 分钟，界面一直停在 45% 会被当成卡死，所以额外显示"已用 N 秒"，
 * 让用户知道它还在跑而不是挂了。
 */
const clockNow = ref(Date.now());
let clockTimer: number | undefined;
function startClock() {
  if (clockTimer !== undefined) return;
  clockTimer = window.setInterval(() => { clockNow.value = Date.now(); }, 1000);
}
function stopClock() {
  if (clockTimer === undefined) return;
  window.clearInterval(clockTimer);
  clockTimer = undefined;
}
/** running 行的已用时长；task.updatedAt 在进度推进到 45% 时刷新，足够近似模型等待起点 */
function elapsedOf(item: { task: { updatedAt: number }; phase: string }): string {
  if (item.phase !== 'running') return '';
  const seconds = Math.max(0, Math.floor((clockNow.value - (item.task.updatedAt || clockNow.value)) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}分${seconds % 60}s`;
}

const ledger = ref<WriteRecord[]>(loadRecords());
const ledgerByItem = computed(() => {
  const map = new Map<string, WriteRecord>();
  for (const record of ledger.value) {
    const id = String(record.itemKey ?? '');
    if (id && !map.has(id)) map.set(id, record);
  }
  return map;
});

const targetImageCount = computed(() => Math.max(1, Number(props.settings.imageCount) || 8));
const sourceLabel = computed(() => ({ fullBox: '妙手全托箱', noClaimed: '公共采集箱 · 未认领', claimed: '公共采集箱 · 已认领', ali1688: '1688 采集库' })[source.value]);

function resultData(response: any): any { return response?.data?.data ?? response?.data ?? response; }

/** 妙手列表接口一个商品只给一张 thumbnail，完整图集在详情里；这里缓存预览时补拉到的图集 */
const detailImages = new Map<string, string[]>();

function imagesOf(row: WorkRow): string[] {
  const full = detailImages.get(row.key);
  return full?.length ? full : row.images;
}

/**
 * 采集到的结构化资料概况。
 *
 * 三围是「缺项询问」的主要来源：卖家没填包装信息的商品，AI 处理后必然要问尺寸。
 * 在列表上先标出来，用户可以先把这类挑出去补，不至于批量跑完才发现一整屏都缺。
 */
function sourceDigestOf(row: WorkRow): string {
  const data = (row.payload ?? row.raw?.productData ?? row.raw ?? {}) as Record<string, any>;
  const snapshot = (data.raw ?? {}) as Record<string, any>;
  const skuCount = Array.isArray(snapshot.skuInfo) ? snapshot.skuInfo.length : 0;
  const specCount = skuCount || (Array.isArray(snapshot.skuAttrs) ? snapshot.skuAttrs.length : 0);
  const pack = (snapshot.packageInfo ?? {}) as Record<string, any>;
  const hasPack = Boolean(Number(pack.length) && Number(pack.width) && Number(pack.height));
  const parts: string[] = [];
  if (specCount) parts.push(`规格 ${specCount}`);
  parts.push(skuCount ? 'SKU 已采' : '无结构化 SKU');
  parts.push(hasPack ? '三围已采' : '无三围');
  return parts.join(' · ');
}

/**
 * 妙手详情缓存。
 *
 * 预览图集和 AI 处理要的是同一份详情（sourceAttrs / skuMap / 完整图集），
 * 之前各拉一次；妙手按账号约 1 次/秒限流，批量处理时等于白等一倍时间。
 */
const detailCache = new Map<string, Record<string, any>>();

/**
 * 补拉详情图集。列表接口的 thumbnail 只有一张，打开预览时点一次详情接口把完整图集拿回来，
 * 否则预览里永远显示「采集图 1」，看起来像采集只采到一张图。
 * 复用 fetchDetail 的缓存：点过预览再跑 AI 不会重复请求。
 * 失败就沿用列表缩略图，不打断预览。
 */
async function hydrateImages(row: WorkRow) {
  if (row.kind === 'ali1688' || detailImages.has(row.key)) return;
  try {
    const item = await fetchDetail(row);
    // 主图 + 详情描述图 + 颜色图，和编辑页同一口径，避免"预览里只有 8 张、编辑页 15 张"
    const urls = collectDetailImages(item).all;
    if (urls.length) {
      detailImages.set(row.key, urls);
      rows.value = [...rows.value]; // 触发预览面板按新图集重算
    }
  } catch { /* 详情拉取失败时保留列表缩略图 */ }
}
function imageCountOf(row: WorkRow): number {
  return row.images.length + (extraImages.get(row.key)?.length ?? 0);
}

/** 匹配用的商品资料：妙手列表只给标题，1688 还能带上类目与属性。 */
function matchInputOf(row: WorkRow): MiaoshouTemplateMatchInput {
  const raw = (row.raw ?? {}) as Record<string, any>;
  const pocket = (raw.productData ?? row.payload ?? {}) as Record<string, any>;
  const inner = (pocket.raw ?? pocket) as Record<string, any>;
  const cateList: string[] = [];
  const pushCate = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string' && item.trim()) cateList.push(item.trim());
      return;
    }
    if (typeof value === 'string' && value.trim()) cateList.push(value.trim());
  };
  pushCate(raw.cateList);
  pushCate(inner.cateList);
  pushCate(inner.categoryName);
  pushCate(pocket.categoryName);
  const attrSource = [inner.sourceAttrs, inner.attributes, pocket.attributes].find((value) => Array.isArray(value)) as
    | Array<Record<string, any>>
    | undefined;
  const attrs = (attrSource ?? [])
    .slice(0, 8)
    .map((attr) => ({ name: String(attr?.name ?? attr?.key ?? ''), value: String(attr?.value ?? '') }))
    .filter((attr) => attr.name || attr.value);
  return {
    key: row.key,
    title: row.title,
    cateList: [...new Set(cateList)].slice(0, 4),
    attrs,
    notes: String(inner.notesText ?? inner.notes ?? '').slice(0, 300),
  };
}

/**
 * 批量匹配模板。已匹配过的行直接跳过，所以队列追加商品时只判定新增的那部分。
 * 匹配不上的再让 AI 按商品生成模板；两步都失败才退回「AI 选类目」，不阻断处理。
 */
type MatchStat = { matched: number; unmatched: number; created: number };
let matchingInFlight: Promise<MatchStat> | null = null;
function ensureMatches(keys: string[]): Promise<MatchStat> {
  // 勾选与入队可能几乎同时触发；复用同一次结果，避免重复调用模型/重复生成模板
  if (matchingInFlight) return matchingInFlight;
  const task = runEnsureMatches(keys);
  matchingInFlight = task;
  void task.finally(() => { if (matchingInFlight === task) matchingInFlight = null; });
  return task;
}

async function runEnsureMatches(keys: string[]): Promise<MatchStat> {
  if (!autoMatchEnabled.value) return { matched: 0, unmatched: 0, created: 0 };
  const targets = rows.value.filter((row) => keys.includes(row.key) && !templateMatches.value.has(row.key));
  if (!targets.length) return { matched: 0, unmatched: 0, created: 0 };
  matching.value = true;
  try {
    const response = await matchMiaoshouTemplates({
      aiConfigId: props.aiConfigId,
      items: targets.map(matchInputOf),
    });
    const body = resultData(response) as { matches?: MiaoshouTemplateMatch[] } | undefined;
    const next = new Map(templateMatches.value);
    for (const match of body?.matches ?? []) next.set(match.key, match);
    // 接口漏返回的行也要落一条，否则每次入队都会重新请求
    for (const row of targets) {
      if (next.has(row.key)) continue;
      next.set(row.key, { key: row.key, templateId: '', templateName: '', confidence: 0, reason: '没有匹配到模板', source: 'none' });
    }
    templateMatches.value = next;
    const matched = targets.filter((row) => next.get(row.key)?.templateId).length;
    let filled = 0;
    // 匹配不上不等于要让人去手选：模板库覆盖不到的品类，让模型照着商品现造一套
    if (autoCreateEnabled.value && props.aiConfigId && matched < targets.length) {
      const rest = targets.filter((row) => !next.get(row.key)?.templateId);
      filled = await generateTemplates(rest, next);
      templateMatches.value = next;
    }
    const resolved = targets.filter((row) => next.get(row.key)?.templateId).length;
    return { matched, unmatched: targets.length - resolved, created: filled };
  } catch (error) {
    ElMessage.warning(`模板自动匹配失败，本次按当前模板处理：${apiErrorText(error)}`);
    return { matched: 0, unmatched: targets.length, created: 0 };
  } finally {
    matching.value = false;
  }
}

/**
 * 为没有对应模板的商品现场生成模板。
 * 生成失败不阻断处理：这些行会退回「AI 选类目」，照常能跑完队列。
 */
async function generateTemplates(targets: WorkRow[], maps: Map<string, MiaoshouTemplateMatch>): Promise<number> {
  try {
    const response = await autofillMiaoshouTemplates({
      aiConfigId: props.aiConfigId,
      items: targets.map(matchInputOf),
    });
    const body = resultData(response) as { templates?: MiaoshouGeneratedTemplate[]; created?: number; reused?: number } | undefined;
    const list = body?.templates ?? [];
    for (const item of list) {
      if (item.template) generatedTemplates.value.set(item.templateId, item.template as unknown as TemuTemplate);
      maps.set(item.key, {
        key: item.key,
        templateId: item.templateId,
        templateName: item.templateName,
        confidence: item.confidence,
        reason: item.reason,
        source: 'ai',
      });
    }
    if (Number(body?.created)) {
      ElMessage.success(`已按商品生成 ${body?.created} 个新模板，可在「智能模板」里查看和微调`);
      emit('templates-changed');
    }
    return list.length;
  } catch (error) {
    ElMessage.warning(`自动生成模板失败，这些商品改由 AI 选类目：${apiErrorText(error)}`);
    return 0;
  }
}

/** 匹配命中的模板；没命中返回 null，调用方据此决定是否固定类目。 */
function matchedTemplateOf(key: string): TemuTemplate | null {
  const match = templateMatches.value.get(key);
  if (!match?.templateId) return null;
  return props.templates.find((item) => item.id === match.templateId)
    ?? generatedTemplates.value.get(match.templateId)
    ?? null;
}

/** 行内展示的模板标签文案（未匹配时显示"AI 选类目"，让用户知道这批会怎么处理）。 */
function templateLabelOf(key: string): string {
  const match = templateMatches.value.get(key);
  if (!match) return '';
  if (!match.templateId) return autoMatchEnabled.value ? '模板待定 · AI 选类目' : '';
  return `${match.templateName || match.templateId} · ${Math.round(match.confidence * 100)}%`;
}

function templateTipOf(key: string): string {
  const match = templateMatches.value.get(key);
  if (!match) return '尚未匹配模板';
  const source = match.source === 'keyword' ? '关键词命中' : match.source === 'ai' ? 'AI 语义判定' : '未匹配';
  const base = `${source}：${match.reason || '无说明'}`;
  // 服务端对没过阈值的命中只回「建议模板」；这里明确说明它没有被套用，
  // 免得用户看到「接近收纳盒」以为已经定了类目。
  return match.suggestedTemplateName
    ? `${base}；接近「${match.suggestedTemplateName}」但未达阈值，需模型或人工确认`
    : base;
}

/** 关闭自动匹配时清掉已有结果，免得旧标签继续指着已经不用的模板。 */
function toggleAutoMatch(value: unknown) {
  const enabled = Boolean(value);
  emit('patch-settings', { autoMatchTemplate: enabled });
  if (!enabled) templateMatches.value = new Map();
}

/** 状态优先级：显式任务态 > 写入台账 > 未处理。 */
function phaseOf(row: WorkRow): ReturnType<typeof taskOf>['phase'] {
  const task = taskOf(row.key);
  const phase = task.phase !== 'idle' ? task.phase : (ledgerByItem.value.has(row.key) ? 'written' : 'idle');
  // 结果由服务端快照回填，是异步的：回填完成前不要把 ready/missing 显示成可写入，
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
    // 已写入妙手的商品默认退出列表：需求是"写完就别在这挂着"。
    // 仍可从「状态 › 已写入」筛出来复核，数据都在写入记录里，不会丢。
    if (item.phase === 'written' && filterPhase.value !== 'written') return false;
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
  // 计数与列表口径保持一致：已写入的不算在"全部"里，否则底部条数会比看到的行多
  const list = decoratedRows.value.filter((item) => item.phase !== 'written');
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
    return '勾选的商品 AI 处理失败，先看失败原因再重新处理（模型账号欠费或余额不足会直接失败）';
  }
  if (phases.includes('missing')) return '勾选的商品还有缺项，先补齐缺项再写入';
  if (phases.includes('idle')) return '勾选的商品还没做 AI 处理，先点「批量 AI 处理」；处理结果已存服务端，刷新后不用重跑';
  if (phases.every((phase) => phase === 'written')) return '勾选的商品都已写入过妙手';
  return '勾选的商品还没有可写入的处理结果';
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
  // 勾选即代表"要处理这批"，顺手把模板配上，用户能在行内直接看到会套哪一套再决定
  scheduleMatch();
}

let matchTimer: number | undefined;
function scheduleMatch() {
  if (!autoMatchEnabled.value) return;
  window.clearTimeout(matchTimer);
  matchTimer = window.setTimeout(() => { void prematchKeys(checked.value); }, 250);
}

async function loadItems() {
  loading.value = true;
  checked.value = [];
  // 换来源/翻页后旧行不会再出现，匹配结果和详情缓存一并清掉，避免 key 撞车时串到别的商品
  templateMatches.value = new Map();
  detailCache.clear();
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
      // 公共箱分「未认领 / 已认领」两个页签；只查未认领会让人以为箱子里没数据
      const tabPaneName = source.value === 'claimed' ? 'claimed' : 'noClaimed';
      const data = resultData(await retryOnRateLimit(() => listMiaoshouPublicItems({ pageNo: pageNo.value, pageSize: pageSize.value, filter: { tabPaneName } })));
      rows.value = (data?.detailList ?? data?.list ?? data?.records ?? data?.items ?? []).map(fromMiaoshou);
      total.value = Number(data?.total ?? data?.totalCount ?? rows.value.length);
    }
    ledger.value = loadRecords();
    // 回填上一轮的结果快照：刷新/换页回来仍是"可写入"，不用把两三分钟的转换重跑一遍
    void hydrateResults(rows.value.map((row) => row.key));
  } catch (error) { toastError(error, '获取商品列表失败'); }
  finally {
    loading.value = false;
    schedulePrematch();
  }
}

let prematchTimer: number | undefined;
/**
 * 列表出来后先跑一遍「只看关键词」的预匹配，命中就在行内标出模板。
 * 这一步不花钱也不等模型（useAi:false），没命中的行留白，
 * 等真正勾选/处理时再交给模型判定，列表不会刷出一片"待定"。
 *
 * 只收带 templateId 的结果：服务端已把没过阈值的命中降级为「建议」，
 * 这里若把弱命中写进缓存，后续 ensureMatches 会因 has(key) 跳过、再也不会复核。
 */
function schedulePrematch() {
  if (!autoMatchEnabled.value || !rows.value.length) return;
  window.clearTimeout(prematchTimer);
  prematchTimer = window.setTimeout(() => { void prematchPage(); }, 300);
}

async function prematchPage() {
  await prematchKeys(rows.value.map((row) => row.key));
}

/** 关键词预匹配：免费、瞬时，只写命中项；未命中的留白，等处理时再问模型。 */
async function prematchKeys(keys: string[]) {
  const targets = rows.value.filter((row) => keys.includes(row.key) && !templateMatches.value.has(row.key));
  if (!targets.length) return;
  try {
    const response = await matchMiaoshouTemplates({ items: targets.map(matchInputOf), useAi: false });
    const body = resultData(response) as { matches?: MiaoshouTemplateMatch[] } | undefined;
    const next = new Map(templateMatches.value);
    for (const match of body?.matches ?? []) if (match.templateId) next.set(match.key, match);
    templateMatches.value = next;
  } catch { /* 预匹配失败无所谓，处理时还会再判一次 */ }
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
  const cached = detailCache.get(row.key);
  if (cached) return cached;
  if (row.kind === 'ali1688') return row.payload ?? row.raw.productData ?? row.raw;
  // 公共箱详情接口只认 commonCollectBoxDetailId。全托箱行的 row.id 是 collectBoxDetailId，
  // 直接传它会被妙手当成"产品不存在"返回 502（与 ProductWorkbench.chooseItem 同一个坑）。
  const publicId = Number(
    (row.raw as Record<string, unknown> | undefined)?.commonCollectBoxDetailId
    ?? (row.raw as Record<string, unknown> | undefined)?.detailId
    ?? row.id,
  ) || 0;
  if (!publicId) return row.raw;
  const data = resultData(await retryOnRateLimit(() => getMiaoshouPublicDetail({ commonCollectBoxDetailId: publicId })));
  const box = data?.editCommonCollectBoxDetail;
  const item = Array.isArray(box) ? box[0] : box;
  let result: Record<string, any>;
  if (item && typeof item === 'object') result = (item.siteCollectItemInfo ?? item) as Record<string, any>;
  else if (data?.siteCollectItemInfo) result = data.siteCollectItemInfo as Record<string, any>;
  else result = (data && typeof data === 'object' ? data : row.raw) as Record<string, any>;
  detailCache.set(row.key, result);
  return result;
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
    // 自动匹配到模板就用它；没匹配到沿用当前模板，但不固定类目 ——
    // 否则会把不匹配的商品硬塞进当前模板的类目里。
    const matched = autoMatchEnabled.value ? matchedTemplateOf(key) : null;
    const tpl = matched ?? props.template;
    const useFixedCategory = !autoMatchEnabled.value || Boolean(matched);
    const base = {
      aiConfigId: props.aiConfigId,
      shopId: props.shopId,
      sourceData: detail,
      sourceType: row.kind === 'ali1688' ? ('ali1688' as const) : ('miaoshou' as const),
      categoryId: useFixedCategory ? (tpl?.categoryId || undefined) : undefined,
      titleRule: tpl?.titleRule || undefined,
      titleLength: props.settings.titleLength,
      originCountry: tpl?.originCountry || undefined,
      originProvince: tpl?.originProvince || undefined,
      selectedPids: tpl?.selectedPids?.length ? tpl.selectedPids : undefined,
      attributeDefaults: tpl?.attributeDefaults?.length ? tpl.attributeDefaults : undefined,
      // 模板默认包装尺寸重量：货源没写尺寸重量时由服务端兜底，并记进 defaultedFields
      defaultPackage: tpl?.defaultPackage,
      imagePrompt: tpl?.imagePrompt || undefined,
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
    applyTemplatePrice(info, tpl);
    setResult(key, info);
    const missing = Array.isArray(info.missingFields) ? (info.missingFields as string[]) : [];
    setTask(key, {
      phase: missing.length ? 'missing' : 'ready',
      progress: 100,
      missing,
      message: degraded ? '模型不支持识图，已按文本资料处理，建议核对图片相关属性' : undefined,
    });
    // 自动生成图片：只给"能直接写入"的商品生成，缺项的商品先生成等于白烧时间
    if (!missing.length && props.settings.autoGenerateImage && props.imageAiConfigId) {
      await autoGenerateImages(key, row, info, tpl);
    }
  } catch (error) {
    if (error instanceof CancelledError) { setTask(key, { phase: 'idle', progress: 0, message: undefined }); return; }
    const message = apiErrorText(error) || 'AI 处理失败';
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

/**
 * 转换成功后的自动生图（设置里的「自动生成图片」）。
 *
 * 一张图 1-2 分钟，所以：只给**没有缺项、可以直接写入**的商品跑（缺项的先生成是白烧时间），
 * 按设置里的「每套张数」截断，中途取消立刻停，失败不把整条队列拖垮。
 */
/** 图片任务返回 /uploads/... 相对地址，补成当前站点地址才能直接显示 */
function absolutizeImage(url: string): string {
  const value = String(url ?? '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  return `${window.location.origin}${value.startsWith('/') ? '' : '/'}${value}`;
}

/** 这张图是不是尺寸图（与生成时的判定保持同一套关键词） */
function isSizePromptOf(item: { prompt?: string; name?: string }): boolean {
  return String(item.name ?? '').includes('尺寸') || /尺寸净底图|尺寸参照|dimension/i.test(String(item.prompt ?? ''));
}

/** 从 SKU 表取第一条有效长宽高（AI 转换结果里的真实/待核对数据，不估算） */
function sizeDimsFromSkuMap(map: unknown): { length?: number; width?: number; height?: number } | null {
  if (!map || typeof map !== 'object') return null;
  for (const sku of Object.values(map as Record<string, any>)) {
    const row = sku ?? {};
    const n = (v: any) => (Number(v) > 0 ? Number(v) : undefined);
    const d = { length: n(row.length), width: n(row.width), height: n(row.height) };
    if (d.length || d.width || d.height) return d;
  }
  return null;
}

async function autoGenerateImages(
  key: string,
  row: WorkRow,
  info: Record<string, any>,
  template: TemuTemplate | null,
) {
  if (!props.imageAiConfigId) return;
  const prompts: Array<{ prompt: string; name?: string }> = template?.carouselPrompts?.length
    ? template.carouselPrompts
    : [{ prompt: template?.imagePrompt || '白底商品图，保留商品真实外观与颜色' }];
  // 一套默认 8 张（1688 七槽 + 尺寸图）：设置里没写张数时按 8 算，别退回只生成 1 张
  const defaultCount = is1688SuitePrompt(prompts[0]?.prompt) ? 8 : 6;
  const limit = Math.max(1, Math.min(prompts.length, Number(props.settings.imageCount) || defaultCount));
  // 基准图优先用公网采集图；本机生成的图（/uploads 或 localhost）服务端也能直接读，留作兜底
  const pool = [info.imgUrls, imagesOf(row)]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .filter((url): url is string => typeof url === 'string' && (/^https?:\/\//i.test(url) || url.startsWith('/uploads/')));
  const base = pool.find((url) => /^https:\/\//i.test(url) && !/localhost|127\.0\.0\.1/i.test(url)) || pool[0] || '';
  if (!base) return;
  const tail = template?.imagePrompt || '';
  const imageAiConfigId = props.imageAiConfigId;
  let items = prompts.slice(0, limit).map((item, index) => ({ item, index }));
  /**
   * 批量场景不适合一条条弹窗问尺寸：货源没给长宽高时，把尺寸图从本批摘掉，
   * 不出"没有数字的尺寸图"（AI 画数字必错位，空白净底图对买家也没意义）。
   * 需要尺寸图的商品，去详情页点「AI 生成套图」，那里会先弹窗问长宽高。
   */
  const batchDims = sizeDimsFromSkuMap(info?.skuMap);
  let skippedSize = false;
  if (!batchDims && items.some(({ item }) => isSizePromptOf(item))) {
    items = items.filter(({ item }) => !isSizePromptOf(item));
    skippedSize = true;
  }
  /** 按模板顺序占位：并行完成的顺序不可控，最后按槽位排回去，封面才是首图 */
  const slots: Array<string | null> = new Array(items.length).fill(null);
  let done = 0;
  let failure = '';
  // 并发跑：单张模型耗时 30-130 秒，串行 6 张要十几分钟；2-3 张并行能把整套压到 1/2~1/3
  const parallel = Math.max(1, Math.min(3, Number(props.settings.concurrency) || 2));
  const pending = [...items];

  // 采集事实前置进 prompt（尺寸图是白底净底口径，不注入事实）
  const collectedFacts = buildCollectedFactsPrompt({
    attributes: info?.attributes,
    skuMap: info?.skuMap,
    title: info?.title,
    notes: info?.notes,
    description: info?.description,
  });
  const runOne = async ({ item, index }: { item: { prompt: string; name?: string }; index: number }) => {
    setTask(key, { phase: 'ready', progress: 100, missing: undefined, message: `生成图 ${index + 1}/${items.length}：${item.name || '生成中'}` });
    const isSize = isSizePromptOf(item);
    const is1688Suite = is1688SuitePrompt(item.prompt);
    // 场景图不能拼模板的主图总要求（纯白/85%-90%/禁模特），否则会被压回白底棚拍；
    // 1688 套图自带场景/白底分工，尾部总纲由后端按槽位补，前端不再拼旧模板的 imagePrompt。
    const tailForShot = isSize || is1688Suite
      ? ''
      : isLifestyleShot(item)
        ? LIFESTYLE_TAIL
        : tail;
    const started = await startMiaoshouImageProcessing({
      imageUrl: base,
      aiConfigId: imageAiConfigId,
      prompt: [isSize ? '' : collectedFacts, item.prompt, tailForShot].filter(Boolean).join('；'),
    });
    // 图片任务落盘后返回的是 /uploads/... 相对地址，补成站点地址才能在列表里显示；
    // 原来这里只认 https 绝对地址，本机跑的时候第一张就被判成"没有返回结果"，一整套图都出不来。
    const raw = String((await waitForAiMaterialImage(started.materialId)) ?? '').trim();
    if (!raw) throw new Error('图片任务没有返回结果');
    let url = absolutizeImage(raw);

    // 尺寸图：AI 只出无字净底图，长宽高数字由程序按真实尺寸叠加（cm/in），绝不交给模型画
    const isSizeShot = isSizePromptOf(item);
    if (isSizeShot && batchDims) {
      try {
        const marked = await annotateMiaoshouSize({ imageUrl: url, ...batchDims });
        const markedUrl = String((marked as any)?.data?.url ?? (marked as any)?.url ?? '');
        if (/^https?:\/\//i.test(markedUrl)) url = markedUrl;
      } catch {
        // 标注失败保留无字底图，不阻断整套生成
      }
    }
    slots[index] = url;
    done += 1;
    setTask(key, { phase: 'ready', progress: 100, missing: undefined, message: `已生成 ${done}/${items.length} 张` });
  };

  try {
    await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, async () => {
      for (;;) {
        if (cancelled.has(key)) return;
        const next = pending.shift();
        if (!next) return;
        try {
          await runOne(next);
        } catch (error) {
          failure = apiErrorText(error) || '生图失败';
          return;
        }
      }
    }));
  } finally {
    // 按模板顺序回填：之前每张都插到最前面，6 张跑完首图变成最后一张尺寸图
    const produced = slots.filter(Boolean) as string[];
    if (produced.length) {
      // 本次生成的图排在前，并按「题图数」收敛：重复点生成不再把 6 张累积成 12 张
      const keptExtra = (extraImages.get(key) ?? []).filter((url) => !produced.includes(url));
      extraImages.set(key, [...produced, ...keptExtra].slice(0, limit));
      const keptInfo = (Array.isArray(info.imgUrls) ? (info.imgUrls as string[]) : []).filter((url) => !produced.includes(url));
      info.imgUrls = [...produced, ...keptInfo].slice(0, Math.min(8, limit));
    }
    if (done) {
      const sizeNote = skippedSize ? '（这批没有长宽高，尺寸图已跳过）' : '';
      setTask(key, { phase: 'ready', progress: 100, message: failure ? `已生成 ${done} 张，其余失败：${failure}${sizeNote}` : `已自动生成 ${done} 张商品图${sizeNote}` });
      // 题图数是按生成图算的（非响应式仓库），补完手动触发一次重算
      rows.value = [...rows.value];
    } else if (failure) {
      setTask(key, { phase: 'ready', progress: 100, message: `生图失败：${failure}` });
    } else if (skippedSize) {
      setTask(key, { phase: 'ready', progress: 100, message: '没有长宽高，这批只剩尺寸图没生成：进详情页「AI 生成套图」会先弹窗问尺寸' });
    }
  }
}

/** 模板价格：只在转换完成时算一次，用户后面手改的价不再覆盖。 */function applyTemplatePrice(info: Record<string, any>, template: TemuTemplate | null) {
  if (!template || !info?.skuMap) return;
  const map = info.skuMap as Record<string, SkuRow>;
  // 模型按约定把 price 填 0 交给人工补，这时要用货源价（info.price）当基数，
  // 否则 0 会被当成"没有采集价"整批跳过，价格永远是 0。
  const sourcePrice = Number(info.price) || 0;
  for (const sku of Object.values(map)) {
    const own = Number(sku?.price);
    const collect = Number.isFinite(own) && own > 0 ? own : sourcePrice;
    if (collect <= 0) continue;
    sku.price = computePrice(collect, template.pricing).toFixed(2);
  }
}

let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  const concurrency = Math.max(1, Math.min(4, Number(props.settings.concurrency) || 2));
  try {
    while (queue.value.length) {
      // 先补匹配再取批：整队一次请求判定，比逐行调模型省得多
      await ensureMatches([...queue.value]);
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

async function queueChecked() {
  if (!checked.value.length) { ElMessage.warning('先勾选要处理的商品'); return; }
  if (!props.aiConfigId) { ElMessage.warning('请先在系统设置里填写内容创作 AI 配置'); return; }
  enqueue(checked.value);
  if (autoMatchEnabled.value) {
    ElMessage.info({
      message: `已加入处理队列：${checked.value.length} 个商品；正在按商品匹配模板，没有对应模板的会现场生成`,
      duration: 4000, grouping: true,
    });
  } else {
    ElMessage.success(`已加入处理队列：${checked.value.length} 个商品`);
  }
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
        const collected = resultOf(item.key);
        const facts = buildCollectedFactsPrompt({
          attributes: collected?.attributes,
          skuMap: collected?.skuMap,
          title: collected?.title ?? item.row.title,
          notes: collected?.notes,
          description: collected?.description,
        });
        const basePrompt = props.template?.imagePrompt || '保留商品外观、颜色、材质和结构，只优化背景与光线，让商品更干净突出，不添加配件、文字、水印。';
        const started = await startMiaoshouImageProcessing({
          imageUrl: cover,
          aiConfigId: props.imageAiConfigId,
          prompt: [facts, basePrompt].filter(Boolean).join('；'),
        });
        const raw = String((await waitForAiMaterialImage(started.materialId)) ?? '').trim();
        if (!raw) throw new Error('图片任务没有返回结果');
        const url = absolutizeImage(raw);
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
  if (!list.length) { ElMessage.warning('没有可写入的商品：需要先 AI 处理且缺项已补齐'); return; }
  if (!props.shopId) { ElMessage.warning('请先在系统设置里选择写入店铺'); return; }
  writing.value = true;
  let success = 0;
  const failures: string[] = [];
  try {
    for (const item of list) {
      const info = resultOf(item.key);
      if (!info) { failures.push(`${item.row.title.slice(0, 14)}：处理结果已失效，请重新处理`); continue; }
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
        // 写入成功即从列表消失：勾选态也一起清掉，免得隐藏的行还占着"已勾选"
        checked.value = checked.value.filter((key) => key !== item.key);
        success += 1;
        emit('wrote', record);
        await sleep(1200);
      } catch (error) {
        const message = apiErrorText(error) || '写入失败';
        failures.push(`${item.row.title.slice(0, 14)}：${message}`);
        setTask(item.key, { phase: 'failed', progress: 100, message });
      }
    }
    if (success) ElMessage.success(`${success} 个商品已写入妙手全托采集箱（未发布），已从列表移除；可在「已写入」筛选或写入记录里查看`);
    if (failures.length) ElMessage.warning({ message: `${failures.length} 个未写入：${failures.slice(0, 2).join('；')}`, duration: 8000 });
  } finally { writing.value = false; }
}

function openJson(row: WorkRow) {
  const info = resultOf(row.key);
  detailJson.value = JSON.stringify(info ?? row.raw, null, 2);
  detailVisible.value = true;
}
/** 列表里的「查看 / 去补齐」直接进单商品详情页：那里能改属性、SKU、图片与价格，不再走快速预览弹窗 */
function openDetail(row: WorkRow) {
  void hydrateImages(row);
  emit('edit', row);
}

const PLATFORM_LABEL: Record<string, string> = {
  temu: 'Temu', shopee: 'Shopee', lazada: 'Lazada', ali1688: '1688',
  aliexpress: '速卖通', shein: 'SHEIN', ozon: 'Ozon', walmart: 'Walmart',
  coupang: 'Coupang', wildberries: 'Wildberries', joom: 'Joom', k3: 'K3',
};

/**
 * 行上显示**货源平台**，不是目标站点。
 * 公共采集箱里可能混着 Temu / Shopee / 1688 多平台货源，只写站点名看不出这批货从哪来。
 */
function rowPlatform(row: WorkRow): string {
  if (row.kind === 'ali1688') return '1688';
  const sources = (row.raw?.sourceList ?? []) as Array<{ source?: string }>;
  const origin = String(sources[0]?.source ?? '').trim().toLowerCase();
  if (origin) return PLATFORM_LABEL[origin] ?? origin.toUpperCase();
  const hit = props.shops.find((shop) => Number(shop.shopId) === Number(props.shopId));
  return hit?.siteName || 'Temu';
}

/** 妙手行绑定的店铺名。不能直接在模板里 shopIds.map(shopName)：map 会把元素当下标传进去 */
function shopsText(shopIds: number[]): string {
  return shopIds.map((id) => shopName(props.shops, id)).join('、');
}

watch(() => props.settings.imageCount, () => { rows.value = [...rows.value]; });

/** 有行在跑才开秒表，全部结束就关掉，避免空转 */
const hasRunning = computed(() => decoratedRows.value.some((item) => item.phase === 'running'));
watch(hasRunning, (running) => { if (running) startClock(); else stopClock(); }, { immediate: true });

onMounted(() => { void loadItems(); });
onUnmounted(() => { stopClock(); });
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
          <el-option label="公共采集箱 · 已认领" value="claimed" />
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
                <el-option label="已写入（默认隐藏）" value="written" />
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
        <el-tooltip content="按商品自动挑模板：中文品名先本地匹配，其余交给 AI 判定；模板库里没有的，AI 会照着商品现建一套" placement="bottom">
          <div class="auto-match">
            <span class="auto-match-label">自动匹配模板</span>
            <el-switch :model-value="autoMatchEnabled" size="small" :loading="matching" @update:model-value="toggleAutoMatch" />
          </div>
        </el-tooltip>
        <el-button size="small" @click="emit('settings')">上架与自动化设置</el-button>
        <el-tooltip
          content="一次处理就产出 Temu 规格（标题 / 类目 / 属性 / SKU）；开了「自动生成图片」会连套图一起出。结果存在服务端，刷新后不用重跑"
          placement="bottom"
        >
          <span class="hint-wrap">
            <el-button size="small" type="primary" :disabled="!checked.length" :loading="busyCount > 0 || matching" @click="queueChecked">
              批量 AI 处理 {{ checked.length || '' }}
            </el-button>
          </span>
        </el-tooltip>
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

    <div class="phase-tabs">
      <button class="phase-tab" :class="{ active: filterPhase === 'all' }" @click="filterPhase = 'all'">
        {{ source === 'ali1688' ? '全部商品' : '待处理' }}<b>{{ stats.all }}</b>
      </button>
      <button class="phase-tab" :class="{ active: filterPhase === 'missing' }" @click="filterPhase = filterPhase === 'missing' ? 'all' : 'missing'">
        待补齐<b>{{ stats.missing }}</b>
      </button>
      <button class="phase-tab" :class="{ active: filterPhase === 'ready' }" @click="filterPhase = filterPhase === 'ready' ? 'all' : 'ready'">
        可写入<b>{{ stats.ready }}</b>
      </button>
      <button class="phase-tab" :class="{ active: filterPhase === 'failed' }" @click="filterPhase = filterPhase === 'failed' ? 'all' : 'failed'">
        处理失败<b>{{ stats.failed }}</b>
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
                @click="openDetail(item.row)"
              />
              <div v-else class="cover empty">无图</div>
              <div class="meta">
                <div class="title" :title="item.row.title">{{ item.row.title }}</div>
                <div class="sub">
                  <span class="platform" :class="{ ali: item.row.kind === 'ali1688' }">{{ rowPlatform(item.row) }}</span>
                  <span>采集 {{ timeText(item.updatedAt) }}</span>
                  <span v-if="item.images === 0" class="warn-text">· 无商品图，需重新采集</span>
                  <span v-else-if="item.row.kind === 'ali1688'" class="digest" title="写入时挂当前选择的店铺">· {{ sourceDigestOf(item.row) }}</span>
                  <span v-else-if="item.row.shopIds.length">· {{ shopsText(item.row.shopIds) }}</span>
                </div>
                <div v-if="templateLabelOf(item.key)" class="tpl-line">
                  <el-tooltip :content="templateTipOf(item.key)" placement="top">
                    <span class="tpl-tag" :class="{ unknown: !matchedTemplateOf(item.key) }">{{ templateLabelOf(item.key) }}</span>
                  </el-tooltip>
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
                <span v-if="item.phase === 'running'" class="pct">{{ item.task.progress }}% · {{ elapsedOf(item) }}</span>
                <span v-else-if="item.phase === 'missing'" class="pct">{{ item.task.missing?.length ?? 0 }} 项</span>
              </div>
              <el-progress
                v-if="['running', 'queued', 'ready', 'missing', 'written'].includes(item.phase)"
                :percentage="item.task.progress || (item.phase === 'queued' ? 4 : 0)"
                :stroke-width="4"
                :show-text="false"
                :status="item.phase === 'missing' ? 'warning' : item.phase === 'ready' || item.phase === 'written' ? 'success' : undefined"
              />
              <div v-if="item.phase === 'failed' || item.task.stale" class="state-msg" :class="{ warn: item.phase !== 'failed' }" :title="item.task.message">{{ item.task.message }}</div>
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
                <el-button text size="small" @click="openDetail(item.row)">查看</el-button>
                <el-button text size="small" type="danger" @click="cancelOne(item.key)">取消</el-button>
              </template>
              <template v-else-if="item.phase === 'ready'">
                <el-button text size="small" type="primary" :loading="writing" @click="writeChecked([item.key])">写入妙手</el-button>
                <el-button text size="small" @click="openDetail(item.row)">查看</el-button>
              </template>
              <template v-else-if="item.phase === 'missing'">
                <el-button text size="small" type="primary" @click="openDetail(item.row)">去补齐</el-button>
                <el-button text size="small" @click="emit('edit', item.row)">编辑</el-button>
              </template>
              <template v-else-if="item.phase === 'failed'">
                <el-button text size="small" type="primary" @click="enqueue([item.key])">重试</el-button>
                <el-button text size="small" @click="openDetail(item.row)">查看</el-button>
              </template>
              <template v-else-if="item.phase === 'written'">
                <el-button v-if="item.row.kind === 'miaoshou'" text size="small" @click="emit('edit', item.row)">查看</el-button>
                <el-button text size="small" @click="openJson(item.row)">数据</el-button>
              </template>
              <template v-else>
                <el-button text size="small" type="primary" @click="enqueue([item.key])">AI 处理</el-button>
                <el-button text size="small" @click="openDetail(item.row)">查看</el-button>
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
          <el-empty :description="source === 'ali1688' ? '1688 采集库还是空的，先用插件或选品页采集商品' : source === 'fullBox' ? '全托采集箱暂无商品，先去妙手采集' : source === 'claimed' ? '公共箱没有已认领商品' : '公共箱没有未认领商品'" :image-size="70" />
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
/* 状态页签：与妙手商品处理页一致——下划线式 + 右上角数量，不再用四张统计卡 */
.phase-tabs{display:flex;align-items:center;gap:4px;border-bottom:1px solid var(--el-border-color-lighter);padding:0 2px}
.phase-tab{position:relative;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;
  border:0;background:none;cursor:pointer;font-size:13px;color:var(--el-text-color-regular)}
.phase-tab:hover{color:var(--el-color-primary)}
.phase-tab b{font-weight:400;font-size:12px;color:var(--el-text-color-placeholder);font-variant-numeric:tabular-nums}
.phase-tab.active{color:var(--el-color-primary);font-weight:500}
.phase-tab.active b{color:var(--el-color-primary)}
.phase-tab.active::after{content:'';position:absolute;left:8px;right:8px;bottom:-1px;height:2px;border-radius:2px;background:var(--el-color-primary)}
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
/* 采集资料概况：比标题弱一级，不抢注意力，但缺三围时要能一眼扫到 */
.digest{color:var(--el-text-color-secondary)}
.tpl-line{margin-top:4px}
.tpl-tag{display:inline-block;font-size:11px;line-height:16px;padding:0 6px;border-radius:4px;cursor:default;
  background:var(--el-color-primary-light-9);color:var(--el-color-primary);border:1px solid var(--el-color-primary-light-7)}
.tpl-tag.unknown{background:var(--el-fill-color-light);color:var(--el-text-color-secondary);border-color:var(--el-border-color-lighter)}
.auto-match{display:inline-flex;align-items:center;gap:6px;padding:0 8px;height:24px;border-radius:6px;background:var(--el-fill-color-light)}
.auto-match-label{font-size:12px;color:var(--el-text-color-regular);white-space:nowrap}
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
.state-msg.warn{color:var(--el-color-warning)}
.cell-actions{display:flex;gap:2px;flex-wrap:nowrap}
.cell-actions :deep(.el-button){padding:2px 4px;height:22px;font-size:12px}
.pt-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.foot-left{display:flex;align-items:center;gap:12px;font-size:12px;color:var(--el-text-color-secondary)}
.foot-left b{color:var(--el-text-color-primary)}
.json{max-height:520px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:12px;border-radius:8px;margin:0}
@media(max-width:1280px){.pt-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
