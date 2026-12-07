<script setup lang="ts">
import { computed, h, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { UploadRequestOptions } from 'element-plus';
import {
  createMiaoshouFullItem,
  getMiaoshouCategoryRules,
  annotateMiaoshouSize,
  getMiaoshouOriginOptions,
  getMiaoshouPublicDetail,
  matchMiaoshouTemplates,
  publishMiaoshouFullItems,
  startMiaoshouImageProcessing,
  transformMiaoshouProduct,
  uploadListingImage,
  uploadMiaoshouImageLink,
  waitForAiMaterialImage,
  type MiaoshouFullItem,
  type MiaoshouOriginCountry,
  type MiaoshouTemplateMatch,
} from '@/api/sourcing';
import { appendRecord } from './ledgerStore';
import { generatedImagesOf, hydrateResults, resultOf, setGeneratedImages, setResult, setTask, taskOf } from './taskStore';
import { ArrowLeft } from '@element-plus/icons-vue';
import { applyEstimatedValue, type EstimatedUpdate } from './workbench/estimated-fields';
import { collectDetailImages } from './workbench/detail-images';
import { buildCollectedFactsPrompt } from './workbench/image-facts';
import { shotDirectiveFor, isLifestyleShot, LIFESTYLE_TAIL } from './workbench/shot-plan';
import { is1688SuitePrompt } from './workbench/carousel-presets';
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

const props = defineProps<{
  shopId?: number;
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>;
  aiConfigId?: number;
  imageAiConfigId?: number;
  template: TemuTemplate | null;
  /** 模板库全集：选中的商品会自动匹配其中一套，也可在这里手动改 */
  templates: TemuTemplate[];
  /** 自动化设置：autoMatchTemplate 关掉就只用手动选中的模板 */
  settings?: { autoMatchTemplate?: boolean; autoGenerateImage?: boolean; concurrency?: number; imageCount?: number };
  /** 从商品处理台"查看/编辑"跳进来时，直接打开这一行；1688 行带 kind=ali1688 */
  focusRow?: MiaoshouFullItem | WorkRow | null;
}>();
const emit = defineEmits<{ (event: 'wrote', record: WriteRecord): void; (event: 'back'): void }>();

const activeRow = ref<MiaoshouFullItem | null>(null);
/** 当前商品的缓存 key：用来查任务状态、判断是不是"处理过但结果没保存下来" */
const activeKey = ref('');
const listSection = ref<InstanceType<typeof WorkbenchListSection> | null>(null);
/** 当前编辑的是妙手采集箱商品还是 1688 采集库商品：决定送 AI 的 sourceType */
const activeSourceType = ref<'miaoshou' | 'ali1688'>('miaoshou');
const detail = ref<Record<string, any> | null>(null);
const detailLoading = ref(false);
const result = ref<Record<string, any> | null>(null);
const rules = ref<CategoryRulePayload | null>(null);
const rulesLoading = ref(false);
const aiLoading = ref(false);
/** 当前商品的模板匹配结果；templateId 为空表示没有接近的模板，类目交回 AI 判断 */
const match = ref<MiaoshouTemplateMatch | null>(null);
const matching = ref(false);
const writeLoading = ref(false);
const generatedImages = ref<string[]>([]);
const manualPriceKeys = ref<Set<string>>(new Set());
const imageTab = ref<'generated' | 'collected' | 'sku'>('generated');
/** 图片查看位置在面板内部，父组件只在切商品时调 resetView 归零 */
const imagePane = ref<InstanceType<typeof WorkbenchImagePane> | null>(null);
const editingImage = ref('');
const editVisible = ref(false);
const detailVisible = ref(false);
const writeTarget = ref<'draft' | 'publish'>('draft');

/** 任务状态显示"处理过"，但结果快照不在：区分于"从未处理"，避免用户误以为白跑了 */
const staleResult = computed(() => !result.value && Boolean(activeKey.value) && taskOf(activeKey.value).stale === true);
/** 编辑区两个页签：商品资料与图片（属性/产地/缺项）与 SKU与包装（尺寸重量与价格） */
const editTab = ref<'product' | 'sku'>('product');
/** 商品标题用采集原标题，AI 生成的英文标题另起一行，避免只看到标题一个反而不认识商品 */
const sourceTitle = computed(() => String(detail.value?.title ?? '未命名商品'));
const resultTitle = computed(() => String(result.value?.title ?? ''));
const detailId = computed(() => {
  const row = activeRow.value as Record<string, any> | null;
  return String(row?.raw?.commonCollectBoxDetailId ?? row?.id ?? '—');
});
const shopLabel = computed(
  () => props.shops.find((shop) => Number(shop.shopId) === Number(props.shopId))?.platformShopName || '未选择店铺',
);
/** skuKey → 规格名（白色/天蓝色…）：SKU 表里显示名字比显示 17020:1 直观 */
const specNames = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {};
  const groups = Array.isArray(result.value?.saleAttributes) ? result.value!.saleAttributes : [];
  for (const group of groups) {
    for (const value of (group?.values ?? [])) {
      if (value?.skuKey) map[String(value.skuKey)] = String(value.name ?? '');
    }
  }
  return map;
});
/** 图片区的「上传图片」复用头顶那个隐藏 upload，避免再放一套上传逻辑 */
const uploadRef = ref<any>(null);
function triggerUpload() {
  const input = uploadRef.value?.$el?.querySelector('input[type="file"]') as HTMLInputElement | null;
  input?.click();
}

/** 生成套图的进度：图生图一张 1-2 分钟，逐张串行，界面要能看出做到第几张 */
/** 生图任务归属的商品 key：切商品后旧任务还在跑，进度与图片必须写回原商品 */
const imagingKey = ref('');
const imaging = computed(() => Boolean(imagingKey.value) && imagingKey.value === activeKey.value);
const imageProgress = ref('');
const imageProgressKey = ref('');

/**
 * 按模板里的轮播提示词逐张图生图，产出直接进「商品图」。
 * 并发张数取自动化设置（默认 2，上限 3）：单张模型耗时 30-130 秒，串行 6 张要十几分钟。
 * 生成结果同时写进 taskStore，切回列表再进来不会丢。
 */
type SizeDims = { length?: number; width?: number; height?: number; weight?: number };

/** 人工填过的尺寸，按 rowKey 暂存：未 AI 处理时也能出带标注的尺寸图，处理完再灌进 skuMap */
const manualSizes = ref<Record<string, SizeDims>>({});
/** 生图前询问尺寸的弹窗 */
const sizeDialogVisible = ref(false);
const sizeForm = reactive<SizeDims>({});
/** 本商品本次会话已确认过尺寸，不再重复打断 */
const sizeConfirmed = ref<Record<string, boolean>>({});
/** 用户选了「这次不出尺寸图」 */
let skipSizeOnce = false;
/** 弹窗最终动作：confirm / skip / ''（直接关掉＝整次取消） */
let sizeDecision: '' | 'confirm' | 'skip' = '';

/** 这张图是不是尺寸图（口径与生成时的判定保持一致） */
function isSizePrompt(item: { prompt?: string; name?: string }): boolean {
  return String(item.name ?? '').includes('尺寸') || /尺寸净底图|尺寸参照|dimension/i.test(String(item.prompt ?? ''));
}

function pickDims(map: unknown): SizeDims | null {
  if (!map || typeof map !== 'object') return null;
  const num = (v: unknown) => (Number(v) > 0 ? Number(v) : undefined);
  for (const sku of Object.values(map as Record<string, any>)) {
    const row = sku ?? {};
    const found = { length: num(row.length), width: num(row.width), height: num(row.height), weight: num(row.weight) };
    if (found.length || found.width || found.height) return found;
  }
  return null;
}

/** 尺寸来源优先级：AI 结果里的 SKU（用户可能已在「SKU与包装」手改）> 生图前填的暂存值 > 采集源 */
function readSizeDims(): SizeDims | null {
  return pickDims(result.value?.skuMap) ?? manualSizes.value[currentRowKey.value] ?? pickDims(detail.value?.skuMap);
}

/**
 * 尺寸图必须问一次的情形：
 *   - 完全没有长宽高（AI 与采集源都没给）；
 *   - 有值但被标记成 AI 估算（estimatedFields 里带 skuMap.*.length 之类）——估的数字标在图上等于图文不符。
 * 人工填过一次就不再打断。
 */
function sizeNeedsConfirm(): boolean {
  if (manualSizes.value[currentRowKey.value]) return false;
  const dims = pickDims(result.value?.skuMap) ?? pickDims(detail.value?.skuMap);
  if (!dims) return true;
  return estimatedSkuMeasures.value.some((field) => /\.(length|width|height)$/.test(field));
}

/** 人工填过尺寸后，AI「估算」标记就不该再挂着（会一直提示"按实物核对"） */
function clearEstimatedMeasures() {
  if (!result.value) return;
  const rest = estimatedFields.value.filter((field) => !/^skuMap\..*\.(length|width|height|weight)$/.test(field));
  if (rest.length !== estimatedFields.value.length) result.value.estimatedFields = rest;
}

/**
 * 把人工尺寸写进指定结果。
 *
 * 必须是「指定结果」而不是闭包里的 result.value：AI 请求返回时用户可能已经切到别的商品，
 * 那时 result.value 指向的是新商品，直接写会把尺寸灌错对象。
 */
function applyDimsToResult(target: Record<string, any> | null | undefined, dims: SizeDims) {
  const map = target?.skuMap;
  if (!map || typeof map !== 'object') return;
  for (const sku of Object.values(map as Record<string, SkuRow>)) {
    if (!sku) continue;
    if (dims.length) sku.length = dims.length;
    if (dims.width) sku.width = dims.width;
    if (dims.height) sku.height = dims.height;
    if (dims.weight) sku.weight = dims.weight;
  }
  const fields = Array.isArray(target.estimatedFields) ? target.estimatedFields : [];
  target.estimatedFields = fields.filter(
    (field: string) => !/^skuMap\..*\.(length|width|height|weight)$/.test(field),
  );
}

/** 把人工填的尺寸写回：本地暂存 + （有结果时）覆盖每个 SKU 并清掉估算标记 */
function applyManualSize(dims: SizeDims) {
  const key = currentRowKey.value;
  if (key) manualSizes.value = { ...manualSizes.value, [key]: dims };
  if (!result.value) return;
  applyDimsToResult(result.value, dims);
  if (activeRow.value) setResult(rowKey(activeRow.value), result.value);
}

/**
 * 生成套图入口：模板里有尺寸图、而尺寸缺失或是估算值时，先弹窗问一次，
 * 拿到真实长宽高再开跑——不再静默出一张没数字的尺寸图。
 */
async function generateGallery() {
  if (!props.imageAiConfigId) {
    ElMessage.warning('先在「上架与自动化设置 › 自动生成图片」里选图片生成 AI 配置');
    return;
  }
  const allPrompts: Array<{ prompt: string; name?: string }> = effectiveTemplate.value?.carouselPrompts?.length
    ? effectiveTemplate.value.carouselPrompts
    : [{ prompt: effectiveTemplate.value?.imagePrompt || '白底商品图，保留商品真实外观与颜色' }];
  // 尺寸确认只针对「本轮真会生成」的图：题图数截断后若已不含尺寸图，就别再弹尺寸框
  const defaultCount = is1688SuitePrompt(allPrompts[0]?.prompt) ? 8 : 6;
  const imageLimit = Math.max(1, Math.min(allPrompts.length, Number(props.settings?.imageCount) || defaultCount));
  const templatePrompts = allPrompts.slice(0, imageLimit);
  if (templatePrompts.some(isSizePrompt) && !sizeConfirmed.value[currentRowKey.value] && sizeNeedsConfirm()) {
    const dims = readSizeDims();
    sizeForm.length = dims?.length;
    sizeForm.width = dims?.width;
    sizeForm.height = dims?.height;
    sizeForm.weight = dims?.weight;
    sizeDecision = '';
    sizeDialogVisible.value = true;
    return;
  }
  await runGallery();
}

/** 弹窗：保存尺寸并开始生成 */
async function confirmSizeAndGenerate() {
  const length = Number(sizeForm.length) > 0 ? Number(sizeForm.length) : 0;
  const width = Number(sizeForm.width) > 0 ? Number(sizeForm.width) : 0;
  if (!length || !width) {
    ElMessage.warning('长和宽至少都要填（尺寸图底部标宽、侧边标高）');
    return;
  }
  const height = Number(sizeForm.height) > 0 ? Number(sizeForm.height) : undefined;
  const weight = Number(sizeForm.weight) > 0 ? Number(sizeForm.weight) : undefined;
  applyManualSize({ length, width, height, weight });
  if (currentRowKey.value) sizeConfirmed.value = { ...sizeConfirmed.value, [currentRowKey.value]: true };
  sizeDecision = 'confirm';
  sizeDialogVisible.value = false;
  skipSizeOnce = false;
  await runGallery();
}

/** 弹窗：这次先不出尺寸图，其余图照常生成 */
async function skipSizeAndGenerate() {
  sizeDecision = 'skip';
  sizeDialogVisible.value = false;
  skipSizeOnce = true;
  ElMessage.info('这次先不生成尺寸图；补好长宽高后可在「SKU与包装」里再生成');
  await runGallery();
}

/** 弹窗被右上角 / ESC 关掉：等于取消本次生成，不要悄悄出一套没尺寸的图 */
function onSizeDialogClosed() {
  if (sizeDecision === '') ElMessage.info('已取消，本次没有生成图片');
  sizeDecision = '';
}

/** 真正产出：按模板并发逐张图生图，结果直接进「商品图」 */
async function runGallery() {
  if (!props.imageAiConfigId) {
    ElMessage.warning('先在「上架与自动化设置 › 自动生成图片」里选图片生成 AI 配置');
    return;
  }
  // 闭包里用不了上面的类型收窄，先存一份
  const imageAiConfigId = props.imageAiConfigId;
  /**
   * 和 AI 处理一样，生图也是长任务：开始前锁定商品上下文。
   * 否则用户切到别的商品后，旧任务会继续用新商品的采集图/结果当参考，
   * 再把旧商品的提示词套上去（生成图物品不一样就是这么来的）。
   */
  const requestKey = activeKey.value;
  const requestResult = result.value;
  const requestCollected = [...collectedImages.value];
  const requestTemplate = effectiveTemplate.value;
  const requestTitle = String(requestResult?.title ?? '');
  const requestPendingMain = requestKey ? pendingMain.value[requestKey] ?? '' : pendingMainImage.value;
  // 基准图优先用采集原图：result.imgUrls[0] 很可能已经是本机生成的图，
  // 拿它当底再生成一遍只会越做越偏离商品本身。
  const pool = [
    ...requestCollected,
    ...(Array.isArray(requestResult?.imgUrls) ? (requestResult!.imgUrls as string[]) : []),
  ].filter((url) => typeof url === 'string' && (/^https?:\/\//i.test(url) || url.startsWith('/uploads/')));
  const base = pool.find((url) => /^https:\/\//i.test(url) && !isLocalImageUrl(url)) || pool[0] || '';
  if (!base) {
    ElMessage.warning('这张商品还没有可用图片：先采集或上传一张商品图，再生成套图');
    return;
  }
  /**
   * 参考图池：以前 6 张全用同一张底图，生成出来就是"同角度换文案"。
   * 这里按分镜轮换不同的采集图（同一件商品的不同角度/细节），
   * 源图本身的角度差异会带进结果，比在提示词里描述"换个角度"有效得多。
   */
  const publicPool = pool.filter((url) => /^https:\/\//i.test(url) && !isLocalImageUrl(url));
  const refPool = publicPool.length ? publicPool : pool;
  const refFor = (index: number) => refPool[index % refPool.length] || base;
  let prompts: Array<{ prompt: string; name?: string }> = requestTemplate?.carouselPrompts?.length
    ? requestTemplate.carouselPrompts
    : [{ prompt: requestTemplate?.imagePrompt || '白底商品图，保留商品真实外观与颜色' }];
  /**
   * 题图数上限：与列表批量生图同一口径。
   * 模板轮播可能比设置里的张数多（比如模板 7 条、题图数设 6），
   * 以前这里直接用全部轮播，导致「限定 6 张」却生成 7 张以上。
   */
  const defaultCount = is1688SuitePrompt(prompts[0]?.prompt) ? 8 : 6;
  const imageLimit = Math.max(1, Math.min(prompts.length, Number(props.settings?.imageCount) || defaultCount));
  prompts = prompts.slice(0, imageLimit);
  // 用户选择「这次不出尺寸图」：把尺寸图从这一轮的任务队列里摘掉，其余图照常
  if (skipSizeOnce) prompts = prompts.filter((item) => !isSizePrompt(item));
  skipSizeOnce = false;
  const tail = requestTemplate?.imagePrompt || '';

  /**
   * 尺寸图：数字绝不让 AI 画（模型画数字必错位）。先出一张无字底图，
   * 再用人工填过 / skuMap 里的真实长宽高走服务端标注接口叠上去（cm/in 双单位）。
   * 走到这里说明尺寸已被用户确认过，直接取用。
   */
  const dims = readSizeDims();

  imagingKey.value = requestKey;
  imageProgressKey.value = requestKey;
  /**
   * 并发张数：原来是一张跑完再发下一张，6 张就是 6 次串行的模型耗时（单张 30-130 秒）。
   * 单张慢是模型本身的限制改不了，但 6 张可以并行。取自动化设置里的并发数（默认 2），
   * 上限 3——妙手约 1 次/秒限流、AI 供应商也有并发上限，开太大反而整批失败。
   */
  const concurrency = Math.min(Math.max(Number(props.settings?.concurrency ?? 2) || 1, 1), 3);
  const queue = prompts.map((item, index) => ({ item, index }));
  /** 按模板顺序占位：并行完成的顺序是乱的，最后按 index 排回去，封面才排在第 1 张 */
  const slots: Array<string | null> = new Array(prompts.length).fill(null);
  const baseImages = generatedImages.value.slice();
  let done = 0;
  let failed = 0;
  /** 没能转存到妙手图床的张数：这些图只有本机地址，写入妙手前要换掉 */
  let localOnly = 0;

  const runOne = async ({ item, index }: { item: { prompt: string; name?: string }; index: number }) => {
    const is1688Suite = is1688SuitePrompt(item.prompt);
    const isSizeShot = String(item.name ?? '').includes('尺寸') || /尺寸参照|dimension/i.test(item.prompt);
    if (activeKey.value === requestKey) {
      imageProgress.value = `正在生成 ${index + 1}/${prompts.length}：${item.name || '商品图'}…${isSizeShot ? '（含尺寸标注）' : ''}`;
    }
    // 尺寸图：只出无字底图，白底/场景由后端风格总纲统一改写，这里不能写死纯白（会和海报场景打架）
    const basePrompt = isSizeShot
      ? '基于参考产品图生成尺寸图：产品正面完整居中、平视或俯拍，占画面 55%-65%；产品左侧与下方留出干净、无杂物的留白区供后期叠加尺寸标注；不生成任何数字、刻度、箭头、软尺或参照物；不改变产品颜色、结构、材质和数量。'
      : item.prompt;
    // 采集事实（材料/尺寸/颜色风格型号/功能介绍）前置进 prompt；尺寸图不注入事实
    const facts = isSizeShot ? '' : buildCollectedFactsPrompt({
      attributes: requestResult?.attributes,
      skuMap: requestResult?.skuMap,
      title: requestTitle,
      notes: (requestResult as any)?.notes,
      description: (requestResult as any)?.description,
    });
    // 每张分配不同机位/景别，并声明"本套第 i 张"，否则模型会照着同一张参考图重复出图。
    // 1688 七槽套图里每条 prompt 已经写死机位/景别，不能再叠 shotDirective，否则两套镜头指令打架。
    const plan = isSizeShot || is1688Suite
      ? ''
      : shotDirectiveFor({ name: item.name, prompt: item.prompt, index, total: prompts.length });
    // 场景图不能拼模板的主图总要求（纯白/85%-90%/禁模特），否则会被压回白底棚拍；
    // 1688 套图自带场景/白底分工，尾部总纲由后端按槽位补，前端不再拼旧模板的 imagePrompt。
    const tailForShot = isSizeShot || is1688Suite
      ? ''
      : isLifestyleShot(item)
        ? LIFESTYLE_TAIL
        : tail;
    const prompt = [facts, plan, basePrompt, tailForShot].filter(Boolean).join('；');
    const task = await startMiaoshouImageProcessing({ imageUrl: refFor(index), aiConfigId: imageAiConfigId, prompt });
    const generated = await waitForAiMaterialImage(task.materialId);
    // 图片任务存在本机（/uploads/...）。妙手图床只收公网地址，本机跑的时候一定传不上去，
    // 所以先按本机地址把图落进商品图——否则生成成功了界面上却"一张图都没有"。
    let localUrl = absolutizeImage(generated);

    // 尺寸图：把真实尺寸标注叠上去，得到新的公网图；标注失败则退回无字底图，不阻断整套
    if (isSizeShot) {
      if (dims) {
        try {
          const marked = await annotateMiaoshouSize({ imageUrl: localUrl, ...dims });
          const markedUrl = String((marked as any)?.data?.url ?? (marked as any)?.url ?? '');
          if (/^https?:\/\//i.test(markedUrl)) {
            localUrl = markedUrl;
          } else {
            ElMessage.warning('尺寸标注返回的地址不可用，这张仍是未标注底图');
          }
        } catch (err) {
          ElMessage.warning(`尺寸标注失败：${(err as Error)?.message || '未知错误'}（这张先用无字底图）`);
        }
      } else {
        ElMessage.warning('尺寸图未标注：SKU 与采集源都没有长宽高，请先在「SKU与包装」补尺寸后重生成');
      }
    }

    let url = localUrl;
    /**
     * 本机地址（/uploads、localhost、127.0.0.1）妙手图床必然访问不到，只会白等一次网络超时。
     * 以前每张都要卡到这里超时才显示，整套图看起来像"暂停"。本机地址直接跳过上传，立即显示。
     */
    const isLocalUrl = /\/uploads\/|localhost|127\.0\.0\.1/i.test(localUrl);
    if (isLocalUrl) {
      localOnly += 1;
    } else {
      try {
        const uploaded = await uploadMiaoshouImageLink(localUrl);
        const payload = (uploaded as any)?.data?.data ?? (uploaded as any)?.data ?? uploaded;
        const hosted = String(payload?.picturePath ?? payload?.imgUrl ?? payload?.url ?? '');
        if (/^https?:\/\//i.test(hosted) && !hosted.includes('/uploads/')) url = hosted;
        else localOnly += 1;
      } catch {
        // 公网地址妙手仍可能拒绝（502 请填写正确的网络地址），保留原地址不影响页面预览
        localOnly += 1;
      }
    }

    slots[index] = url;
    done += 1;
    // 每完成一张就刷新一次列表，按模板顺序展示（不要按完成顺序，否则 1 号槽位会变成最后完成的）
    // 本次生成的图排在前，总张数按「题图数」收敛：重复点生成不再把 6 张累积成 12 张。
    const producedSoFar = slots.filter(Boolean) as string[];
    const nextImages = [...producedSoFar, ...baseImages].slice(0, imageLimit);
    if (activeKey.value === requestKey) {
      generatedImages.value = nextImages;
      imageTab.value = 'generated';
      imageProgress.value = `已完成 ${done}/${prompts.length} 张：${item.name || '商品图'}`;
    }
    // 图片永远写回发起任务的商品；当前已切走时只落库，不动新商品的界面
    if (requestKey) setGeneratedImages(requestKey, nextImages);
  };

  try {
    const workers = Array.from({ length: Math.min(concurrency, prompts.length) }, async () => {
      for (;;) {
        const next = queue.shift();
        if (!next) return;
        try {
          await runOne(next);
        } catch (error) {
          // 单张失败不拖垮整套：剩下几张继续出，最后统一提示哪几张失败
          failed += 1;
          ElMessage.warning(`${next.item.name || `第 ${next.index + 1} 张`}生成失败：${(error as Error)?.message || '未知错误'}`);
        }
      }
    });
    await Promise.all(workers);

    const produced = slots.filter(Boolean) as string[];
    const stillActive = activeKey.value === requestKey;
    if (produced.length) {
      if (requestResult) {
        // 首图优先级：用户手动指定 > 本次生成的封面图 > 原有图片
        const existing = (Array.isArray(requestResult.imgUrls) ? (requestResult.imgUrls as string[]) : [])
          .filter((url) => !produced.includes(url));
        const ordered = [requestPendingMain, ...produced, ...existing].filter(Boolean) as string[];
        // 平台最多 8 张，同时不超过本次「题图数」，避免商品图越跑越多
        requestResult.imgUrls = Array.from(new Set(ordered)).slice(0, Math.min(8, imageLimit));
        // 生成图同时进 result.imgUrls，这里显式回写一次快照，刷新后商品图序列不丢
        if (requestKey) setResult(requestKey, requestResult);
      }
      if (stillActive) {
        // SKU 图跟着用生成图：只填空位，用户手动指定过的不覆盖
        syncGeneratedToSkus(false);
        ElMessage.success(`已生成 ${produced.length} 张商品图，可点缩略图「编辑」继续修`);
      } else {
        ElMessage.info(`已为上一个商品生成 ${produced.length} 张图，切回该商品即可查看`);
      }
      if (failed) ElMessage.warning(`${failed} 张没生成成功，可再点一次「AI 生成套图」补`);
      if (localOnly) {
        ElMessage.warning({
          message: `${localOnly} 张图暂存在本机：妙手只读公网图片地址。用 start-public.cmd 走公网隧道启动后重新生成，才能写入妙手`,
          duration: 8000,
        });
      }
    } else if (failed) {
      ElMessage.error(`${failed} 张全部生成失败，看提示里的原因后重试`);
    }
  } finally {
    if (imagingKey.value === requestKey) imagingKey.value = '';
    if (imageProgressKey.value === requestKey) {
      imageProgressKey.value = '';
      if (activeKey.value === requestKey) imageProgress.value = '';
    }
  }
}
/** 图片任务返回的是 /uploads/... 相对地址，补成当前站点地址才能在页面里直接显示 */
function absolutizeImage(url: string): string {
  const value = String(url ?? '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  return `${window.location.origin}${value.startsWith('/') ? '' : '/'}${value}`;
}
/** 详情里的三组图（主图 / 详情描述图 / 颜色图）：以前只读主图，界面看起来"图片不全" */
const detailImages = computed(() => collectDetailImages(detail.value as Record<string, any> | null));
/**
 * 用户删掉的图。采集图在货源那边删不掉（刷新/重拉还会回来），所以只在本商品里排除，
 * 生成图则由 generatedImages 与 result.imgUrls 直接剔除。
 */
const removedImages = ref<string[]>([]);
const collectedImages = computed<string[]>(() =>
  detailImages.value.all.filter((url) => !removedImages.value.includes(url)),
);
const skuImages = computed<string[]>(() => {
  // 生成图优先：SKU 图最终随商品写入妙手，生成图比采集来的颜色小图清楚得多
  const list: string[] = [...generatedImages.value];
  // 颜色图垫底：还没做 AI 处理时「SKU 图」也不该是空的
  list.push(...detailImages.value.colors);
  const map = result.value?.skuMap;
  if (map && typeof map === 'object') {
    for (const sku of Object.values(map as Record<string, SkuRow>)) {
      if (sku?.imgUrl) list.push(sku.imgUrl);
    }
  }
  return [...new Set(list.filter(Boolean))];
});
/** 新 SKU 的默认图：主图优先，其次生成图 / 采集图 / SKU 图里随便一张能用的 */
const fallbackSkuImage = computed(() => mainImageUrl.value || generatedImages.value[0] || collectedImages.value[0] || skuImages.value[0] || '');
/**
 * 还没做 AI 处理时没有 imgUrls 可排序，但用户仍可以先挑一张首图。
 * 按 rowKey 暂存，等 AI 处理出结果时再插到 imgUrls 第一位。
 */
const pendingMain = ref<Record<string, string>>({});
const currentRowKey = computed(() => (activeRow.value ? rowKey(activeRow.value) : ''));
const pendingMainImage = computed(() => (currentRowKey.value ? pendingMain.value[currentRowKey.value] ?? '' : ''));
const mainImageUrl = computed(() => String(result.value?.imgUrls?.[0] ?? pendingMainImage.value ?? ''));
const skuRows = computed<Array<{ key: string; sku: SkuRow }>>(() => {
  const map = result.value?.skuMap;
  if (!map || typeof map !== 'object') return [];
  return Object.entries(map as Record<string, SkuRow>).map(([key, sku]) => ({ key, sku }));
});
const missingFields = computed<string[]>(() => (Array.isArray(result.value?.missingFields) ? (result.value!.missingFields as string[]) : []));
/** 模型按商品常识推断出来的取值（枚举属性择近值、包装尺寸重量估值），不拦写入但要提示核对 */
const estimatedFields = computed<string[]>(() => (Array.isArray(result.value?.estimatedFields) ? (result.value!.estimatedFields as string[]) : []));
/** SKU 尺寸重量里被标成估算的项：SKU 页签顶部要提示"这组数字是 AI 估的" */
const estimatedSkuMeasures = computed(() => estimatedFields.value.filter((field) => field.startsWith('skuMap.')));

/**
 * 命中的模板优先；没有命中就沿用当前模板。
 * 区别只在于要不要固定类目：命中才传 categoryId，否则让服务端 AI 从类目树里选，
 * 免得把不匹配的商品硬塞进当前模板的类目。
 */
const effectiveTemplate = computed<TemuTemplate | null>(() => {
  const id = match.value?.templateId;
  if (id) return props.templates.find((item) => item.id === id) ?? props.template;
  return props.template;
});
const useFixedCategory = computed(() => {
  // 关掉自动匹配就等于回到"手动选一个模板"，这时沿用全局模板固定类目才是旧行为
  if (props.settings?.autoMatchTemplate === false) return true;
  return Boolean(match.value?.templateId);
});
const matchConfidenceText = computed(() => (match.value?.templateId ? `${Math.round(match.value.confidence * 100)}%` : ''));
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
  removedImages.value = [];
  imageTab.value = 'generated'; imagePane.value?.resetView();
  // 换商品回到第一个页签，避免还停在上一件商品的 SKU 页以为没数据
  editTab.value = 'product';
  match.value = null;
}

/**
 * 选中商品后自动判断该用哪套模板。
 * 单条调用，命中关键词时几乎瞬时，需要模型判定也就几秒；
 * 失败就静默退回当前模板，不打断编辑。
 */
async function matchTemplateFor(row: MiaoshouFullItem | WorkRow | null, data: Record<string, any> | null) {
  match.value = null;
  if (!row || props.settings?.autoMatchTemplate === false) return;
  const workRow = row as WorkRow;
  const pocket = (workRow.payload ?? (workRow.raw as Record<string, any>)?.productData ?? workRow.raw ?? {}) as Record<string, any>;
  const inner = (pocket.raw ?? pocket) as Record<string, any>;
  const source = (data ?? {}) as Record<string, any>;
  const listOf = (...values: unknown[]) => values
    .flatMap((value) => (Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? [value] : []))
    .map((value) => String(value).trim())
    .filter(Boolean)
    .slice(0, 4);
  matching.value = true;
  try {
    const response = await matchMiaoshouTemplates({
      aiConfigId: props.aiConfigId,
      items: [{
        key: String(workRow.key ?? 'current'),
        title: String(source.title ?? workRow.title ?? ''),
        cateList: listOf(source.cateList, inner.cateList, source.categoryName, inner.categoryName),
        attrs: (Array.isArray(source.sourceAttrs) ? source.sourceAttrs : Array.isArray(inner.sourceAttrs) ? inner.sourceAttrs : [])
          .slice(0, 8)
          .map((attr: any) => ({ name: String(attr?.name ?? ''), value: String(attr?.value ?? '') })),
        notes: String(source.notesText ?? inner.notesText ?? '').slice(0, 300),
      }],
    });
    const body = unwrapData(response) as { matches?: MiaoshouTemplateMatch[] } | undefined;
    match.value = body?.matches?.[0] ?? null;
  } catch {
    match.value = null; // 匹配失败不影响手动选模板继续做
  } finally {
    matching.value = false;
  }
}

/** 手动改模板：置信度按 100% 处理，避免把人工选择显示成"不确定" */
function pickTemplate(id: string) {
  if (!id) { match.value = null; return; }
  const hit = props.templates.find((item) => item.id === id);
  if (!hit) return;
  match.value = { key: 'current', templateId: hit.id, templateName: hit.name, confidence: 1, reason: '手动指定', source: 'keyword' };
}

async function chooseItem(row: MiaoshouFullItem | WorkRow) {
  const workRow = row as WorkRow;
  const isAli1688 = workRow?.kind === 'ali1688';
  activeSourceType.value = isAli1688 ? 'ali1688' : 'miaoshou';
  activeRow.value = row as MiaoshouFullItem;
  result.value = null; generatedImages.value = []; manualPriceKeys.value = new Set(); rules.value = null;
  removedImages.value = [];
  imageTab.value = 'generated'; imagePane.value?.resetView();

  // 列表行本来就带着标题和缩略图，先拿它铺底：点「查看」立刻有内容，
  // 不用等详情接口回来才从"未命名商品 + 空白图区"跳到真实数据。
  const rowImages = Array.isArray(workRow.images) ? workRow.images.filter(Boolean) : [];
  if (!isAli1688) {
    detail.value = { title: String(workRow.title ?? ''), imgUrls: rowImages } as Record<string, any>;
    if (rowImages.length) imageTab.value = 'collected';
  }

  // 列表里已经跑过 AI 的商品，结果与生成图都还在内存里（taskStore），进来要直接回填。
  // 之前这里一律清空，用户看到的就是"属性空、产地空、生成图 0"，只能再等 2-3 分钟重跑。
  const cachedKey = rowKey(row as MiaoshouFullItem);
  activeKey.value = cachedKey;

  // 详情接口和结果快照并行发：快照多半在内存/缓存里，详情才是慢的那个
  const source = (workRow.raw ?? row) as MiaoshouFullItem;
  const id = isAli1688 ? 0 : itemId(source);
  let detailPromise: Promise<Record<string, any> | null> | null = null;
  if (id) {
    detailLoading.value = true;
    detailPromise = retryOnRateLimit(() => getMiaoshouPublicDetail({ commonCollectBoxDetailId: id }))
      .then((response) => unwrapDetail(response))
      .catch((error) => { toastError(error, '读取商品详情失败'); return null; })
      .finally(() => { if (activeRow.value === row) detailLoading.value = false; });
  }

  // 刷新后内存是空的，先从服务端补这份快照；期间用户又点了别的商品就放弃这次回填
  if (!resultOf(cachedKey)) {
    await hydrateResults([cachedKey]);
    if (activeRow.value !== row) return;
  }
  const cached = resultOf(cachedKey);
  if (cached) {
    result.value = { ...cached };
    if (Number(result.value.cid)) void loadRules(Number(result.value.cid));
  }
  const cachedImages = generatedImagesOf(cachedKey);
  if (cachedImages.length) generatedImages.value = [...cachedImages];

  // 1688 行没有妙手明细 ID，采集资料就是全部事实来源，直接拿来编辑与重跑 AI
  if (isAli1688) {
    const payload = (workRow.payload ?? (workRow.raw as Record<string, any>)?.productData ?? workRow.raw ?? {}) as Record<string, any>;
    const images = Array.isArray(workRow.images) ? workRow.images.filter(Boolean) : [];
    detail.value = { ...payload, imgUrls: images.length ? images : payload.imgUrls };
    imageTab.value = 'collected';
    detailLoading.value = false;
    void matchTemplateFor(workRow, detail.value);
    return;
  }

  // WorkRow 上只有 id（= 采集箱明细 ID），没有 commonCollectBoxDetailId；
  // 详情接口要的是后者，直接从 raw 里取，否则会拿明细 ID 去查，接口报「找不到对应产品」，
  // 详情拿不到就只能退回列表行的 thumbnail，采集图永远是 1 张。
  if (!detailPromise) { detailLoading.value = false; return; }
  const fresh = await detailPromise;
  if (activeRow.value !== row) return;
  detail.value = fresh ?? (row as Record<string, any>);
  // 采集图是选品后的第一手资料，默认停在采集图而不是空的生成图。
  if (!generatedImages.value.length) imageTab.value = 'collected';
  void matchTemplateFor(workRow, detail.value);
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
  // 详情还在路上时 detail 只有列表行的标题/缩略图，送模型会缺属性表和描述
  if (detailLoading.value) { ElMessage.warning('商品详情还在读取，稍等一下再处理'); return; }
  if (!props.aiConfigId) { ElMessage.warning('先在顶部填写已启用的内容创作 AI 配置 ID'); return; }
  if (!detail.value && !generatedImages.value.length) { ElMessage.warning('请选择采集商品或先上传商品图'); return; }

  /**
   * 锁定「发起请求时」的商品上下文。
   *
   * AI 处理要跑 1-3 分钟，用户很可能中途切到别的商品。完成回调里如果继续读
   * activeRow/result/detail，就会把 A 商品的标题、类目、图片写到 B 商品名下
   * （表现为「英文标题是面包刀、来源和图片是充电口防雨罩」）。所以 requestKey 一旦确定，
   * 结果只写回这个 key，界面也只在这个 key 仍是当前商品时才更新。
   */
  const requestKey = activeKey.value;
  const requestShopId = props.shopId;
  const requestTemplate = effectiveTemplate.value;
  const requestDetail = detail.value;
  const requestSourceType = activeSourceType.value;
  const requestImages = modelImages();
  const requestFixedCategory = useFixedCategory.value;
  const requestSite = requestShopId
    ? props.shops.find((shop) => Number(shop.shopId) === Number(requestShopId))?.site
    : undefined;
  const requestPendingMain = requestKey ? pendingMain.value[requestKey] ?? '' : '';
  const requestManualSize = requestKey ? manualSizes.value[requestKey] : undefined;
  const requestManualPriceKeys = new Set(manualPriceKeys.value);

  aiLoading.value = true;
  try {
    const response = await transformMiaoshouProduct({
      aiConfigId: props.aiConfigId,
      shopId: requestShopId,
      sourceData: requestDetail ?? { title: '以图建品' },
      sourceType: requestSourceType,
      imageUrls: requestImages,
      // 只有命中模板才固定类目；没命中就让服务端 AI 从类目树里选，别硬塞
      categoryId: requestFixedCategory ? (requestTemplate?.categoryId || undefined) : undefined,
      titleRule: requestTemplate?.titleRule || undefined,
      imagePrompt: requestTemplate?.imagePrompt || undefined,
      originCountry: requestTemplate?.originCountry || undefined,
      originProvince: requestTemplate?.originProvince || undefined,
      // 模板勾选的属性让 AI 重点输出；配了默认值的，AI 判断不出来就按默认值补。
      selectedPids: requestTemplate?.selectedPids?.length ? requestTemplate.selectedPids : undefined,
      attributeDefaults: requestTemplate?.attributeDefaults?.length ? requestTemplate.attributeDefaults : undefined,
      // 模板默认包装尺寸重量：AI 判断不出来时兜底，服务端会记进 defaultedFields
      defaultPackage: requestTemplate?.defaultPackage,
    });
    const body: any = (response as any)?.data ?? response;
    const info = body?.siteCollectItemInfo ?? (response as any)?.siteCollectItemInfo ?? body;
    if (!info || typeof info !== 'object') throw new Error('AI 返回结果为空');
    const target = info as Record<string, any>;
    if (requestShopId) {
      target.collectBoxDetailShopList = [{ shopId: requestShopId, ...(requestSite ? { site: requestSite } : {}) }];
    }
    // 处理前用户已经挑过首图：置顶到 imgUrls[0]，别被 AI 返回的顺序盖掉
    if (requestPendingMain) {
      const list = Array.isArray(target.imgUrls) ? (target.imgUrls as string[]) : [];
      target.imgUrls = Array.from(new Set([requestPendingMain, ...list])).slice(0, 8);
      const next = { ...pendingMain.value };
      delete next[requestKey];
      pendingMain.value = next;
    }
    // 用户生图前已经填过真实尺寸：灌进新结果，别让 AI 的估算值把它盖掉
    if (requestManualSize) applyDimsToResult(target, requestManualSize);
    applyTemplatePrice(false, target, requestDetail, requestTemplate, requestManualPriceKeys);

    const startedActive = activeKey.value === requestKey;
    if (startedActive) {
      result.value = target;
      await loadRules(Number(target.cid));
    }
    // 结果写回内存仓库：回到列表直接就是"可写入"，再点进来也不用重跑。
    // 状态也要一起写，否则列表按任务态判断仍是「未处理」，勾选批量写入时被筛掉。
    const missing = Array.isArray(target.missingFields) ? (target.missingFields as string[]) : [];
    if (requestKey) {
      setResult(requestKey, target);
      setTask(requestKey, { phase: missing.length ? 'missing' : 'ready', progress: 100, missing });
    }
    // loadRules 也是异步的：等它回来时用户可能又切了商品，这里重新判定一次
    const stillActive = activeKey.value === requestKey;
    if (!stillActive) {
      ElMessage.info('上一个商品的 AI 处理已完成，结果已保存；切回该商品即可查看');
      return;
    }

    // 设置里开了「自动生成图片」：和商品处理台同一条规则——缺项先不烧图，处理完直接出套图。
    // 之前只有列表批量处理会出图，在编辑页点「AI 处理」永远只有规格没有图，看起来像没生效。
    const autoOn = Boolean(props.settings?.autoGenerateImage);
    const hasImageAi = Boolean(props.imageAiConfigId);
    const canAutoGenerate = !missing.length && autoOn && hasImageAi;
    ElMessage.success(
      canAutoGenerate
        ? 'AI 处理完成：Temu 规格已生成，正在按模板生成商品图（1-2 分钟/张）'
        : 'AI 处理完成：Temu 规格已生成，核对属性和价格后可直接写入',
    );
    // 没出图时一定给出原因：原来「有缺项」这条分支什么都不提示，
    // 用户开着一键生图却看着图片没变，只会以为图生图坏了。
    if (canAutoGenerate) {
      if (!generatedImages.value.length) void generateGallery();
      else ElMessage.info('已有生成图，自动生图跳过；要重做点右上角「AI 生成套图」');
    } else if (autoOn && !hasImageAi) {
      ElMessage.warning('已开启「自动生成图片」，但没选图片生成 AI 配置，先去顶部左侧选一个');
    } else if (autoOn && missing.length) {
      ElMessage.info({
        message: `有 ${missing.length} 项缺项（${missing.slice(0, 3).join('、')}${missing.length > 3 ? ' 等' : ''}），本次没有自动出图；可直接点「AI 生成套图」生成，或补齐缺项后重新处理`,
        duration: 8000,
      });
    } else if (hasImageAi) {
      ElMessage.info({
        message: '只生成了 Temu 规格：要出图点右上角「AI 生成套图」，或在自动化设置里打开「自动生成图片」',
        duration: 6000,
      });
    }
  } catch (error) { toastError(error, 'AI 处理失败'); }
  finally { aiLoading.value = false; }
}

/**
 * 类目官方属性规则按「cid + 店铺」缓存：同一类目的商品来回切换时不用每次都等妙手，
 * 属性卡直接就有 44 项可改。规则本身很少变，会话内复用足够。
 */
const rulesCache = new Map<string, CategoryRulePayload>();

async function loadRules(cid: number) {
  if (!cid) { rules.value = null; return; }
  const cacheKey = `${cid}|${props.shopId ?? 0}`;
  const cached = rulesCache.get(cacheKey);
  if (cached) { rules.value = cached; return; }
  rules.value = null;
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
    rulesCache.set(cacheKey, rules.value);
  } catch (error) { toastError(error, '读取类目官方属性失败'); }
  finally { rulesLoading.value = false; }
}

/** 模板公式价：手动改过的 SKU 不重复计算。 */
/**
 * 模板公式价。
 *
 * target / sourceDetail / template 都允许显式传入：AI 请求返回时用户可能已经切商品，
 * 这时必须按「发起请求时的商品」算价，不能读当前的 result/detail。
 */
function applyTemplatePrice(
  force: boolean,
  target: Record<string, any> | null = result.value,
  sourceDetail: Record<string, any> | null = detail.value,
  template = effectiveTemplate.value,
  skipKeys: Set<string> = manualPriceKeys.value,
) {
  if (!target?.skuMap || !template) return;
  const collectPrices = (sourceDetail?.skuMap ?? {}) as Record<string, any>;
  const rawPrice = sourceDetail?.price as unknown;
  const fallback = typeof rawPrice === 'number'
    ? rawPrice
    : rawPrice && typeof rawPrice === 'object'
      // 1688 采集价是 { price, promotionPrice, consignPrice } 结构，按代发价优先
      ? Number((rawPrice as Record<string, unknown>).consignPrice ?? (rawPrice as Record<string, unknown>).promotionPrice ?? (rawPrice as Record<string, unknown>).price ?? 0) || 0
      : 0;
  for (const [key, sku] of Object.entries(target.skuMap as Record<string, SkuRow>)) {
    if (!force && skipKeys.has(key)) continue;
    const collect = Number(collectPrices[key]?.price ?? fallback) || 0;
    // 没有采集价（例如从写入记录重写）时不覆盖已有价格，否则公式会把价格算成纯加价。
    if (collect <= 0) continue;
    sku.price = computePrice(collect, template.pricing).toFixed(2);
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
  if (!url) return;
  // 没做 AI 处理时先记账：等结果回来再置顶，避免按钮永远灰着没法用
  if (!result.value) {
    if (!currentRowKey.value) return;
    pendingMain.value = { ...pendingMain.value, [currentRowKey.value]: url };
    ElMessage.success('已记为首图：AI 处理完成、写入妙手时排第一张');
    return;
  }
  const rest = (result.value.imgUrls ?? []).filter((item: string) => item !== url);
  result.value.imgUrls = [url, ...rest];
  if (activeRow.value) setResult(rowKey(activeRow.value), result.value);
  ElMessage.success('已设为首图');
}

function openEditor(url: string) {
  editingImage.value = url;
  editVisible.value = true;
}

/** 工具栏「删除当前图」：先确认再删，避免误点到缩略图旁边就少一张 */
async function askDeleteImage(url: string) {
  if (!url) return;
  try {
    await ElMessageBox.confirm(
      '删除后这张图会从当前商品的图片列表里移除，写入妙手时不再使用。磁盘上的原文件不会被删除，需要时可以重新上传。',
      '删除这张图',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger' },
    );
  } catch {
    return;
  }
  onImageDeleted(url);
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

/**
 * 删除当前图片。生成图直接从「商品图」列表与写入用 imgUrls 里剔除；
 * 采集图货源侧删不掉，记进 removedImages 后从本商品里隐藏。
 */
function onImageDeleted(url: string) {
  if (!url) return;
  editVisible.value = false;
  editingImage.value = '';

  const wasGenerated = generatedImages.value.includes(url);
  generatedImages.value = generatedImages.value.filter((item) => item !== url);
  if (wasGenerated && activeRow.value) setGeneratedImages(rowKey(activeRow.value), generatedImages.value);

  if (result.value) {
    const rest = (result.value.imgUrls ?? []).filter((item: string) => item !== url);
    result.value.imgUrls = rest;
    // 删掉首图后剩余图会自动顶上；但妙手要求轮播图至少 5 张，少了要提前说
    if (rest.length && rest.length < 5) {
      ElMessage.warning(`商品图剩 ${rest.length} 张：妙手要求轮播图至少 5 张，写入前先补图`);
    }
  }
  if (!wasGenerated && detailImages.value.all.includes(url)) {
    removedImages.value = [...new Set([...removedImages.value, url])];
  }
  // 待定的首图指向被删的图时清掉，让剩余图里的第一张顶上（不传到妙手）
  if (currentRowKey.value && pendingMain.value[currentRowKey.value] === url) {
    const next = { ...pendingMain.value };
    delete next[currentRowKey.value];
    pendingMain.value = next;
  }
  // 商品图删空了就别停在一个空分组上，自动切到还有图的那组
  if (!generatedImages.value.length && imageTab.value === 'generated' && collectedImages.value.length) {
    imageTab.value = 'collected';
  }
  ElMessage.success('已删除该图片');
}

function addSku() {
  if (!result.value) return;
  const map = (result.value.skuMap ?? {}) as Record<string, SkuRow>;
  // 删过 SKU 后再加：SKU${数量+1} 可能撞上已有键（SKU1、SKU3 → 新键又算出 SKU3），往后顺延
  let next = Object.keys(map).length + 1;
  let key = `SKU${next}`;
  while (map[key]) key = `SKU${++next}`;
  map[key] = { key, itemNum: '', imgUrl: fallbackSkuImage.value || null, price: '', length: '', width: '', height: '', weight: '', netWeight: null };
  result.value.skuMap = { ...map };
  // 规格名列表与 skuMap 按下标对应，新增行要跟着补一条，否则后端只能用"规格N"兜底
  const options = Array.isArray(result.value.specOptions) ? (result.value.specOptions as string[]) : [];
  if (options.length && options.length === Object.keys(map).length - 1) {
    result.value.specOptions = [...options, `规格${next}`];
  }
}

function removeSku(key: string) {
  if (!result.value) return;
  const info = result.value;
  const oldMap = (info.skuMap ?? {}) as Record<string, SkuRow>;
  const oldKeys = Object.keys(oldMap);
  const options: string[] = Array.isArray(info.specOptions) ? (info.specOptions as unknown[]).map(String) : [];
  // skuKey → 规格展示名：saleAttributes 里的名字最准，取不到就按同位序退回 specOptions
  const labelOf = (skuKey: string, index: number) => specNames.value[skuKey] || options[index] || skuKey;
  const labels = new Map(oldKeys.map((item, index) => [item, labelOf(item, index)]));

  const map = { ...oldMap };
  delete map[key];
  info.skuMap = map;
  const remain = Object.keys(map);

  // 后端 ensureSkuContract 用 specOptions[index] 当规格名：删了 SKU 不同步，
  // 后面的规格会整体错位（删掉「蓝色」后「绿色」会被写成「蓝色」），写到 Temu 就是错规格。
  if (options.length === oldKeys.length) {
    info.specOptions = remain.map((item) => labels.get(item) ?? item);
  }
  // 预览与提交里的销售属性同步裁掉，别还挂着已删除的规格
  if (Array.isArray(info.saleAttributes)) {
    info.saleAttributes = info.saleAttributes.map((group: any) => ({
      ...group,
      values: (Array.isArray(group?.values) ? group.values : []).filter(
        (value: any) => !value?.skuKey || remain.includes(String(value.skuKey)),
      ),
    }));
  }
  // 已删除行的"AI 估算"标记一起清掉，别让缺项提示指向不存在的 SKU
  if (Array.isArray(info.estimatedFields)) {
    info.estimatedFields = info.estimatedFields.filter((field: any) => !String(field).startsWith(`skuMap.${key}.`));
  }
}

/**
 * 把生成图同步到 SKU 行：写入妙手时 SKU 图用的就是这里的 imgUrl，
 * 以前它一直是采集来的颜色小图，跟商品图那套海报完全不是一个画质。
 *
 * overwrite=false：只填空位，保留用户手动指定的图（生成完自动跑一次）
 * overwrite=true：覆盖全部，用于「用生成图同步」按钮
 */
function syncGeneratedToSkus(overwrite = false) {
  const images = generatedImages.value;
  if (!result.value) return;
  if (!images.length) {
    if (overwrite) ElMessage.warning('还没有生成图：先点「AI 生成套图」');
    return;
  }
  const map = (result.value.skuMap ?? {}) as Record<string, SkuRow>;
  const keys = Object.keys(map);
  if (!keys.length) return;
  let changed = 0;
  keys.forEach((key, index) => {
    const row = map[key];
    if (!overwrite && String(row.imgUrl ?? '').trim()) return;
    // SKU 比生成图多时循环取，至少每行都有图
    const next = images[index % images.length];
    if (row.imgUrl === next) return;
    row.imgUrl = next;
    changed += 1;
  });
  if (!changed) {
    ElMessage.info(overwrite ? 'SKU 图已经是最新的生成图' : '每个 SKU 都已有图，需要替换请点「用生成图同步」');
    return;
  }
  result.value.skuMap = { ...map };
  if (activeRow.value) setResult(rowKey(activeRow.value), result.value);
  ElMessage.success(`已把生成图同步到 ${changed} 个 SKU`);
}

const MEASURE_FIELDS = ['length', 'width', 'height', 'weight'] as const;

/**
 * 同一套包装在多个规格（颜色/数量）之间通常完全一致，逐行填 6 遍没有意义。
 * 以第 1 行为准一键铺给其余 SKU：用户点这个按钮就是要统一，所以是覆盖式；
 * 源字段为空时跳过，不会把下面已经填好的值清空。
 */
function copySkuMeasures() {
  if (!result.value?.skuMap) return;
  const map = result.value.skuMap as Record<string, SkuRow>;
  const rows = Object.values(map);
  if (rows.length < 2) {
    ElMessage.info('只有 1 个 SKU，不需要同步');
    return;
  }
  const has = (value: unknown) => String(value ?? '').trim() !== '';
  // 第 1 行全空时退回"第一个填过的行"，避免刚打开就报错
  const source = MEASURE_FIELDS.some((field) => has(rows[0][field]))
    ? rows[0]
    : rows.find((sku) => MEASURE_FIELDS.some((field) => has(sku[field])));
  if (!source) {
    ElMessage.warning('第 1 个 SKU 还没填长宽高或重量：先在第 1 行填完再点同步');
    return;
  }
  let changed = 0;
  for (const sku of rows) {
    if (sku === source) continue;
    for (const field of MEASURE_FIELDS) {
      if (!has(source[field])) continue;
      if (String(sku[field] ?? '') !== String(source[field] ?? '')) {
        sku[field] = source[field];
        changed += 1;
      }
    }
  }
  clearEstimatedMeasures();
  if (activeRow.value) setResult(rowKey(activeRow.value), result.value);
  ElMessage.success(
    changed
      ? `已把第 1 行同步给其余 ${rows.length - 1} 个 SKU（更新 ${changed} 个字段）`
      : '其余 SKU 已与第 1 行一致，无需同步',
  );
}

/** 本机/内网地址妙手读不到（会报「请填写正确的网络地址」）：写入前先挡一下并说清办法 */
function isLocalImageUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url));
    const host = parsed.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0'
      || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  } catch {
    return true;
  }
}

function validateBeforeWrite(): string {
  if (!result.value) return '请先做 AI 处理';
  if (!props.shopId) return '请在顶部选择妙手 Temu 全托店铺';
  if (missingFields.value.length) return `还有 ${missingFields.value.length} 项待补（${missingSummaryText.value}），先补齐再写入`;
  if (!skuRows.value.length) return 'Temu 全托 SKU 不能为空';
  if (skuRows.value.some(({ sku }) => !(Number(sku.price) > 0))) return '请补齐所有 SKU 价格';
  const imageUrls = Array.isArray(result.value.imgUrls) ? (result.value.imgUrls as string[]) : [];
  const localCount = imageUrls.filter((url) => isLocalImageUrl(url)).length;
  if (localCount) {
    return `商品图里有 ${localCount} 张是本机地址，妙手读不到：用 start-public.cmd 走公网隧道启动后重新生图，或先把这些图换成采集图`;
  }
  // SKU 图现在会同步成生成图，同样要检查本机地址，否则写入时逐个 SKU 报错
  const skuLocal = Object.values((result.value.skuMap ?? {}) as Record<string, SkuRow>)
    .filter((sku) => isLocalImageUrl(String(sku?.imgUrl ?? ''))).length;
  if (skuLocal) {
    return `有 ${skuLocal} 个 SKU 图是本机地址，妙手读不到：改用公网图片，或到 SKU 页签换成采集图`;
  }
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
    // 记下对应的采集箱行 key：列表据此判断"已写入"，写入成功的商品会从列表退出
    itemKey: activeKey.value || undefined,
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
    // 写入成功就退出工作台与列表：需求是写完不在本项目继续占位（记录可在「已写入」里查）
    if (activeKey.value) setTask(activeKey.value, { phase: 'written', progress: 100, message: undefined });
    if (record.publishStatus === 'published') ElMessage.success('已写入并发布到店铺后台，到 Temu 卖家中心提交审核后上线；该商品已从列表移除');
    else if (record.publishStatus === 'failed') ElMessage.warning({ message: `已写入采集箱，发布未成功：${record.publishMessage}`, duration: 6000 });
    else ElMessage.success('已写入妙手全托采集箱，状态为未发布；该商品已从列表移除');
    result.value = null;
    await listSection.value?.loadItems();
  } catch (error) {
    record.message = apiErrorText(error) || '写入失败';
    appendRecord(record);
    emit('wrote', record);
    toastError(error, '写入妙手失败');
  } finally { writeLoading.value = false; }
}

/** 详情页直接改 AI 推断的枚举值：写回结果，并从推断列表里移除（人已经确认过） */
function applyEstimatedAttribute(payload: EstimatedUpdate) {
  if (!result.value) return;
  result.value = applyEstimatedValue(result.value, payload);
  if (activeKey.value) setResult(activeKey.value, result.value);
}

/**
 * 写入前的一次轻确认：详情页已经把标题、类目、属性、SKU、图片都摊开了，
 * 不再弹「商品快速预览」整套弹窗，只用一段摘要确认目标与关键数字。
 */
async function confirmWrite() {
  const invalid = validateBeforeWrite();
  if (invalid) { ElMessage.warning(invalid); return; }
  const info = result.value!;
  const skuList = Object.values((info.skuMap ?? {}) as Record<string, any>);
  const prices = skuList.map((sku) => Number(sku?.price)).filter((value) => Number.isFinite(value) && value > 0);
  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 0;
  const priceText = prices.length ? `¥${min.toFixed(2)}${max > min ? ` - ¥${max.toFixed(2)}` : ''}` : '未填价格';
  const attributeCount = (Array.isArray(info.attributes) ? info.attributes.length : 0)
    + (Array.isArray(info.saleAttributes) ? info.saleAttributes.length : 0);
  const lines = [
    `标题：${String(info.title ?? '').slice(0, 40) || '未生成'}`,
    `类目：${info.cid || '待定'} ｜ 属性 ${attributeCount} 项`,
    `SKU：${skuList.length} 个 ｜ 价格 ${priceText}`,
    `图片：采集 ${collectedImages.value.length} 张 ｜ 生成 ${generatedImages.value.length} 张`,
    `目标：${writeTarget.value === 'publish' ? '妙手 Temu 全托 · 写入并发布' : '妙手 Temu 全托 · 未发布'}`,
  ];
  // 用 VNode 拼多行：文本节点会自动转义，标题里带 < > 也不会被当成 HTML
  const summary = h('div', { style: 'line-height:1.8;font-size:13px' }, lines.map((line) => h('div', line)));
  try {
    await ElMessageBox.confirm(summary, '确认写入妙手', {
      confirmButtonText: '确认写入',
      cancelButtonText: '再检查一下',
      type: 'info',
      customClass: 'write-confirm-box',
    });
  } catch {
    return;
  }
  await writeToMiaoshou();
}

watch(() => effectiveTemplate.value?.id, () => { if (result.value) applyTemplatePrice(false); });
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
        <el-button size="small" :icon="ArrowLeft" @click="emit('back')">返回商品处理</el-button>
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
            <h3 :title="resultTitle || sourceTitle">{{ resultTitle || sourceTitle }}</h3>
            <div class="edit-meta">
              <span>ID: {{ detailId }}</span>
              <span class="sep">·</span>
              <span>{{ shopLabel }} · {{ writeTarget === 'publish' ? '写入并发布' : '妙手未发布' }}</span>
            </div>
            <div class="tags">
              <el-tag v-if="result" size="small" type="success">Temu 规格已生成</el-tag>
              <el-tag v-else size="small" type="info">未处理</el-tag>
              <el-tooltip
                :content="match?.reason || (props.settings?.autoMatchTemplate === false ? '自动匹配已关闭，使用当前模板' : '没有接近的模板，类目交给 AI 判断')"
                placement="top"
              >
                <el-select
                  v-if="props.settings?.autoMatchTemplate !== false"
                  :model-value="match?.templateId ?? ''"
                  size="small"
                  class="tpl-select"
                  :loading="matching"
                  @update:model-value="pickTemplate"
                >
                  <el-option label="类目交给 AI 判断（不用模板）" value="" />
                  <el-option
                    v-for="item in templates"
                    :key="item.id"
                    :label="`${item.name} · ${item.categoryName || '未绑定类目'}`"
                    :value="item.id"
                  />
                </el-select>
              </el-tooltip>
              <el-tag
                v-if="matchConfidenceText"
                size="small"
                :type="(match?.confidence ?? 0) >= 0.55 ? 'primary' : 'warning'"
              >匹配 {{ matchConfidenceText }}</el-tag>
              <el-tag v-if="props.settings?.autoMatchTemplate === false && template" size="small">{{ template.name }} · {{ template.categoryId || '未绑定类目' }}</el-tag>
              <el-tag v-if="missingFields.length" size="small" type="warning">待补 {{ missingFields.length }} 项</el-tag>
              <el-tooltip v-if="estimatedFields.length" :content="estimatedFields.join('、')" placement="bottom">
                <el-tag size="small" type="info">AI 推断 {{ estimatedFields.length }} 项</el-tag>
              </el-tooltip>
            </div>
          </div>
          <div class="edit-actions">
            <el-upload ref="uploadRef" :show-file-list="false" :http-request="uploadRequest" accept="image/png,image/jpeg,image/webp">
              <el-button size="small">上传图片</el-button>
            </el-upload>
            <el-tooltip :content="imageProgress || '按模板的轮播提示词逐张图生图'" placement="bottom">
              <el-button size="small" :loading="imaging" :disabled="!collectedImages.length" @click="generateGallery">
                AI 生成套图
              </el-button>
            </el-tooltip>
            <el-tooltip
              :content="result ? '与列表的「批量 AI 处理」是同一个动作，会重新生成标题 / 类目 / 属性 / SKU' : '与列表的「批量 AI 处理」是同一个动作：一次生成标题、类目、属性、SKU'"
              placement="bottom"
            >
              <el-button size="small" :loading="aiLoading" :disabled="detailLoading" :type="result ? 'default' : 'primary'" @click="runAi">{{ result ? '重新 AI 处理' : 'AI 处理（生成 Temu 规格）' }}</el-button>
            </el-tooltip>
          </div>
        </header>

        <div class="edit-tabs">
          <button type="button" class="tab" :class="{ active: editTab === 'product' }" @click="editTab = 'product'">商品资料与图片</button>
          <button type="button" class="tab" :class="{ active: editTab === 'sku' }" @click="editTab = 'sku'">
            SKU与包装<em v-if="skuRows.length">{{ skuRows.length }}</em>
          </button>
        </div>

        <div class="edit-body" :class="{ single: editTab === 'sku' }">
          <!-- 详情还在路上时只显示一条细进度条，不再整块遮罩：标题/缩略图/旧结果先看到 -->
          <div v-if="detailLoading" class="load-line" />
          <template v-if="editTab === 'product'">
            <WorkbenchImagePane
              v-model:tab="imageTab"
              ref="imagePane"
              :generated-images="generatedImages"
              :collected-images="collectedImages"
              :sku-images="skuImages"
              :main-image-url="mainImageUrl"
              :can-set-main="Boolean(result) || Boolean(generatedImages.length || collectedImages.length || skuImages.length)"
              @set-main="setMainImage"
              @edit="openEditor"
              @delete="askDeleteImage"
              @upload="triggerUpload"
            />

            <div class="pane-form">
              <el-alert v-if="staleResult" class="stale-alert" type="warning" :closable="false" show-icon>
                <template #title>
                  这条商品之前处理过，但结果没有保存下来（多半是在旧版页面上处理的）
                  <el-button link type="primary" size="small" :loading="aiLoading" @click="runAi">立即重新处理</el-button>
                </template>
              </el-alert>
              <div class="card">
                <div class="card-head"><h4>基本信息</h4></div>
                <div class="info-row">
                  <span class="k">
                    <el-tooltip
                      placement="top"
                      content="1688 供应商原标题（原样采集，可能本来就是英文关键词堆砌）。它只作为 AI 输入：提取品类、卖点、尺寸、适用场景；真正写入 Temu 的是下面「英文标题」那一栏，由 AI 按平台字数与规范重写。"
                    >
                      <span class="k-label">来源标题<em class="q">?</em></span>
                    </el-tooltip>
                  </span>
                  <span class="v clamp3" :title="sourceTitle">{{ sourceTitle }}</span>
                </div>
                <div class="info-row">
                  <span class="k">英文标题</span>
                  <span class="v">{{ resultTitle || 'AI 处理后生成' }}</span>
                </div>
                <div class="info-row">
                  <span class="k">类目</span>
                  <span class="v">
                    <el-tag size="small">{{ result?.cid || effectiveTemplate?.categoryId || '待定' }}</el-tag>
                    <span class="muted">{{ effectiveTemplate?.categoryPath || '未绑定类目，由 AI 自动匹配' }}</span>
                  </span>
                </div>
              </div>

              <WorkbenchAttributeCard
                :result="result"
                :rules="rules"
                :rules-loading="rulesLoading"
                :template="effectiveTemplate"
                @change="onAttributeChange"
              />

              <WorkbenchOriginCard
                :result="result"
                :countries="originCountries"
                @set-origin="setOrigin"
              />

              <WorkbenchMissingCard
                :has-result="Boolean(result)"
                :fields="missingFields"
                :estimated="estimatedFields"
                :result="result"
                :rules="rules?.productAttributeRules"
                :rules-loading="rulesLoading"
                @update-attribute="applyEstimatedAttribute"
              />
            </div>
          </template>

          <WorkbenchSkuCard
            v-else
            :sku-rows="skuRows"
            :total-price="totalPrice"
            :template="effectiveTemplate"
            :spec-names="specNames"
            :estimated-measures="estimatedSkuMeasures"
            :has-generated-images="generatedImages.length > 0"
            @add="addSku"
            @remove="removeSku"
            @copy-measures="copySkuMeasures"
            @apply-template-price="applyTemplatePrice"
            @manual-price="(key: string) => manualPriceKeys.add(key)"
            @sync-images="syncGeneratedToSkus"
          />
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
            <el-button size="small" :icon="ArrowLeft" @click="emit('back')">返回列表</el-button>
            <el-button type="primary" :loading="writeLoading" @click="confirmWrite">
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
      :default-prompt="effectiveTemplate?.imagePrompt"
      :can-delete="imageTab !== 'sku'"
      @replaced="onImageReplaced"
      @deleted="onImageDeleted"
    />

    <el-dialog v-model="detailVisible" title="完整商品数据" width="900px" append-to-body>
      <pre class="json">{{ JSON.stringify(result ?? detail, null, 2) }}</pre>
    </el-dialog>

    <!-- 尺寸图必须用真实三围：缺失或是 AI 估算时，生图前先问一次，不让用户拿到一张没数字/数字错的图 -->
    <el-dialog
      v-model="sizeDialogVisible"
      title="生成尺寸图需要长宽高"
      width="440px"
      append-to-body
      :close-on-click-modal="false"
      @closed="onSizeDialogClosed"
    >
      <p class="size-tip">
        尺寸图要把长宽高和 cm / in 直接标在图上，只能用真实数据（AI 画数字会错位）。
        填商品本体或包装的外形尺寸，长和宽必填，高与重量可选。
      </p>
      <p v-if="estimatedSkuMeasures.length" class="size-warn">
        当前这几个数字是 AI 估算的，请按实物核对后再生成。
      </p>
      <div class="size-form">
        <label>长 (cm)<el-input-number v-model="sizeForm.length" :min="0" :precision="1" :step="1" size="small" controls-position="right" /></label>
        <label>宽 (cm)<el-input-number v-model="sizeForm.width" :min="0" :precision="1" :step="1" size="small" controls-position="right" /></label>
        <label>高 (cm)<el-input-number v-model="sizeForm.height" :min="0" :precision="1" :step="1" size="small" controls-position="right" /></label>
        <label>重量 (g)<el-input-number v-model="sizeForm.weight" :min="0" :precision="0" :step="10" size="small" controls-position="right" /></label>
      </div>
      <template #footer>
        <el-button size="small" @click="skipSizeAndGenerate">这次不出尺寸图</el-button>
        <el-button size="small" type="primary" @click="confirmSizeAndGenerate">保存并开始生成</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.pw{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;min-height:0;flex:1 1 auto}
.pw-edit{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.editor-bar{display:flex;align-items:center;gap:10px;padding:6px 12px;border-bottom:1px solid var(--el-border-color-lighter);background:var(--el-fill-color-lighter)}
.editor-bar :deep(.el-button){padding:0 4px;height:22px}
.edit-head{display:flex;justify-content:space-between;gap:12px;padding:12px 14px;border-bottom:1px solid var(--el-border-color-lighter)}
.edit-title{min-width:0;flex:1}
/* 1688 原标题常是几百字符的关键词堆砌，整段铺开会把页面顶下去；这里折两行，鼠标悬停看全文 */
.edit-title h3{margin:0;font-size:14px;line-height:1.4;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;
  -webkit-box-orient:vertical;word-break:break-word}
.tags{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
.tags .tpl-select{width:210px}
.edit-actions{display:flex;gap:8px;align-items:flex-start;flex:none}
/* 详情加载中的细进度条：不遮内容，只提示还在拉数据 */
.load-line{position:absolute;top:0;left:0;height:2px;border-radius:2px;background:var(--el-color-primary);
  animation:loadline 1.1s ease-in-out infinite;z-index:3}
@keyframes loadline{0%{left:0;width:6%}50%{left:40%;width:30%}100%{left:94%;width:6%}}
.edit-body{position:relative;flex:1;display:grid;grid-template-columns:minmax(300px,1fr) minmax(420px,1.1fr);grid-template-rows:minmax(0,1fr);gap:14px;padding:14px;min-height:0;overflow:hidden}
/* 右侧资料列自己滚：属性面板展开时左图区与页头页脚不动 */
.pane-form{display:flex;flex-direction:column;gap:12px;min-width:0;min-height:0;overflow-y:auto;padding-right:4px;scrollbar-gutter:stable}
.pane-form>*{flex:none}
.edit-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 14px;border-top:1px solid var(--el-border-color-lighter)}
.foot-left,.foot-right{display:flex;align-items:center;gap:10px}
.mono{font-family:ui-monospace,monospace;font-size:11px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
.hint.ok{color:var(--el-color-success)}
.json{max-height:520px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:12px;border-radius:8px;margin:0}
.size-tip{margin:0 0 10px;font-size:12px;line-height:1.7;color:var(--el-text-color-regular)}
.size-warn{margin:0 0 10px;font-size:12px;line-height:1.6;color:var(--el-color-warning);background:var(--el-color-warning-light-9);padding:6px 8px;border-radius:6px}
.size-form{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px}
.size-form label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--el-text-color-secondary)}
.size-form :deep(.el-input-number){width:100%}
/* 头条信息：与妙手编辑弹窗一致，标题下面是 ID/店铺这行灰字 */
.edit-meta{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:12px;color:var(--el-text-color-secondary)}
.edit-meta .sep{color:var(--el-text-color-placeholder)}
/* 页签：商品资料与图片 / SKU与包装 */
.edit-tabs{display:flex;align-items:center;gap:22px;padding:0 14px;border-bottom:1px solid var(--el-border-color-lighter)}
.edit-tabs .tab{position:relative;height:36px;padding:0 2px;border:0;background:none;cursor:pointer;
  font-size:13px;color:var(--el-text-color-regular)}
.edit-tabs .tab:hover{color:var(--el-color-primary)}
.edit-tabs .tab.active{color:var(--el-color-primary);font-weight:500}
.edit-tabs .tab.active::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px;background:var(--el-color-primary)}
.edit-tabs .tab em{margin-left:6px;padding:0 5px;border-radius:8px;font-style:normal;font-size:11px;
  color:var(--el-color-primary);background:var(--el-color-primary-light-9)}
.edit-body.single{grid-template-columns:minmax(0,1fr);grid-template-rows:auto;overflow:auto}
/* 基本信息卡：标签列固定宽度，值可换行 */
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px;background:var(--el-bg-color)}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.info-row{display:grid;grid-template-columns:96px minmax(0,1fr);gap:10px;align-items:start;font-size:12px;margin-bottom:8px}
.info-row .k{color:var(--el-text-color-secondary)}
.info-row .v{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;line-height:1.6}
/* 来源标题折 3 行，完整内容看 hover 提示 */
.info-row .v.clamp3{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;
  white-space:normal;word-break:break-word}
.k-label{display:inline-flex;align-items:center;gap:3px;cursor:help}
.k-label .q{display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;border-radius:50%;
  border:1px solid var(--el-border-color);font-style:normal;font-size:10px;line-height:1;color:var(--el-text-color-placeholder)}

.muted{color:var(--el-text-color-secondary)}
@media(max-width:1280px){.pw{grid-template-columns:260px minmax(0,1fr)}.edit-body{grid-template-columns:1fr;grid-template-rows:auto;overflow:auto}.pane-form{overflow:visible}}
</style>
