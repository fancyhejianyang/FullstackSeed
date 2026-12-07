<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { getMiaoshouCategoryRules } from '@/api/sourcing';
import { groupMissingFields, missingLabel, missingSummary } from './labels';
import { useImageRetry } from './workbench/image-retry';
import { describeEstimatedFields } from './workbench/estimated-fields';

const props = defineProps<{
  modelValue: boolean;
  info: Record<string, any> | null;
  collectedImages: string[];
  generatedImages: string[];
  skuImages: string[];
  sourceTitle: string;
  /** 当前是第几个商品 / 共几个，用于标题栏定位 */
  ordinal?: number;
  totalCount?: number;
  /** 缺项未补齐时不允许直接写入 */
  confirmDisabled?: boolean;
  confirmText?: string;
  /** 这条还没做 AI 转换时，允许在预览里直接发起处理 */
  showProcess?: boolean;
  /** 类目官方属性规则：父级已加载就直接用，省一次请求；没有就自己按 cid 拉 */
  rules?: Array<{ pid: number; name: string; values?: Array<{ vid: number; name: string }> }> | null;
}>();const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'confirm'): void;
  (event: 'detail'): void;
  (event: 'prev'): void;
  (event: 'next'): void;
  (event: 'process'): void;
  (event: 'update-attribute', payload: { field: string; name: string; pid: number; vid: number; value: string }): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const tab = ref<'generated' | 'collected' | 'sku'>('generated');
const index = ref(0);
const showAllAttributes = ref(false);
/** 父级没传规则时自己拉一份，用来给推断项提供官方取值下拉 */
const localRules = ref<Array<{ pid: number; name: string; values: Array<{ vid: number; name: string }> }>>([]);
const rulesLoading = ref(false);

const groups = computed(() => ({
  generated: props.generatedImages,
  collected: props.collectedImages,
  sku: props.skuImages,
}));
const images = computed(() => groups.value[tab.value] ?? []);
const current = computed(() => images.value[index.value] ?? images.value[0] ?? '');
/** 图床偶发失败时自动重拉，仍失败才显示「点此重试」 */
const { srcOf: imgSrc, onError: imgError, retry: imgRetry } = useImageRetry();

const attributes = computed(() => {
  const info = props.info ?? {};
  const product = (Array.isArray(info.attributes) ? info.attributes : []).map((item: any) => ({ name: String(item.name ?? ''), value: String(item.value ?? '') }));
  const sale = (Array.isArray(info.saleAttributes) ? info.saleAttributes : []).map((item: any) => ({ name: String(item.name ?? ''), value: String(item.value ?? '') }));
  return [...product, ...sale].filter((item) => item.name && item.value);
});
const shownAttributes = computed(() => (showAllAttributes.value ? attributes.value : attributes.value.slice(0, 4)));
const missingFields = computed<string[]>(() => (Array.isArray(props.info?.missingFields) ? props.info!.missingFields : []));
const missingGroups = computed(() => groupMissingFields(missingFields.value));
const missingSummaryText = computed(() => missingSummary(missingFields.value));
/** 未转换时 info 为空，界面必须说清"还没生成"，不能把空字段显示成"属性完整"。 */
const hasResult = computed(() => Boolean(props.info && Object.keys(props.info).length));
/** 服务端按模板默认包装尺寸/重量补齐的字段，摊开给运营确认，避免把兜底值当采集值。 */
const defaultedFields = computed<string[]>(() => (Array.isArray(props.info?.defaultedFields) ? props.info!.defaultedFields : []));
const defaultedText = computed(() => defaultedFields.value.slice(0, 4).map(missingLabel).join('、') + (defaultedFields.value.length > 4 ? ' …' : ''));
/** 模型推断/估算出来的取值（枚举属性择近值、包装尺寸重量估值）：不阻止写入，但要提示核对。 */
const estimatedFields = computed<string[]>(() => (Array.isArray(props.info?.estimatedFields) ? props.info!.estimatedFields : []));
const estimatedEntries = computed(() => describeEstimatedFields(estimatedFields.value));
/** 高影响项数量：风格/图案/主题这类会影响搜索曝光，值得人工看一眼 */
const estimatedHighCount = computed(() => estimatedEntries.value.filter((entry) => entry.impact === 'high').length);
/** 属性规则按 pid 去重：妙手同一 pid 会重复出现（封面材质/填充材料/内衬材质），不去重下拉会重复 */
const productRules = computed(() => {
  const raw = (props.rules?.length ? props.rules : localRules.value) ?? [];
  const seen = new Map<number, { pid: number; name: string; values: Array<{ vid: number; name: string }> }>();
  for (const rule of raw) {
    if (!rule || !rule.name || seen.has(rule.pid)) continue;
    seen.set(rule.pid, { pid: rule.pid, name: rule.name, values: rule.values ?? [] });
  }
  return [...seen.values()];
});
function ruleOf(name: string) {
  return productRules.value.find((rule) => rule.name === name) ?? null;
}
function valueOfAttribute(name: string): string {
  const list = Array.isArray(props.info?.attributes) ? (props.info!.attributes as Record<string, any>[]) : [];
  return String(list.find((item) => String(item?.name ?? '') === name)?.value ?? '');
}
/** 包装度量：取第一个 SKU 的对应字段展示，改值请去 SKU 页签 */
function skuValueOf(field: string): string {
  const hit = /\.([A-Za-z]+)$/.exec(field);
  const key = hit?.[1];
  const sku = firstSku.value as Record<string, any> | null;
  if (!key || !sku) return '—';
  const value = sku[key];
  return value === null || value === undefined || value === '' ? '—' : `${value}${key === 'weight' ? ' g' : ' cm'}`;
}
function changeEstimated(field: string, name: string, valueName: string) {
  const rule = ruleOf(name);
  const option = rule?.values.find((item) => item.name === valueName);
  if (!rule || !option) return;
  emit('update-attribute', { field, name, pid: rule.pid, vid: option.vid, value: option.name });
}
async function loadRulesForPreview() {
  if (props.rules?.length || rulesLoading.value) return;
  const cid = Number(props.info?.cid);
  if (!cid) return;
  rulesLoading.value = true;
  try {
    const response = await getMiaoshouCategoryRules({ cid });
    const payload = (response as any)?.data?.data ?? (response as any)?.data ?? response;
    localRules.value = (Array.isArray(payload?.productAttributeRules) ? payload.productAttributeRules : []).map((rule: any) => ({
      pid: Number(rule.pid),
      name: String(rule.name ?? ''),
      values: (Array.isArray(rule.values) ? rule.values : []).map((value: any) => ({
        vid: Number(value.vid),
        name: String(value.name ?? ''),
      })),
    }));
  } catch {
    // 拉不到规则就退化成纯文字展示，不挡预览
  } finally {
    rulesLoading.value = false;
  }
}

const firstSku = computed(() => {
  const map = props.info?.skuMap;
  if (!map || typeof map !== 'object') return null;
  const values = Object.values(map as Record<string, any>);
  return values[0] ?? null;
});
const packageSize = computed(() => {
  const sku = firstSku.value;
  if (!sku) return '未填写';
  const parts = [sku.length, sku.width, sku.height].map((value: any) => (value === null || value === undefined || value === '' ? '-' : String(value)));
  return parts.every((part: string) => part === '-') ? '未填写' : `${parts.join(' × ')} cm`;
});
const packageWeight = computed(() => {
  const weight = firstSku.value?.weight;
  return weight === null || weight === undefined || weight === '' ? '未填写' : `${weight} g`;
});
const skuCount = computed(() => {
  const map = props.info?.skuMap;
  return map && typeof map === 'object' ? Object.keys(map).length : 0;
});
const priceText = computed(() => {
  const prices = Object.values((props.info?.skuMap ?? {}) as Record<string, any>)
    .map((sku: any) => Number(sku?.price))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!prices.length) return '待补价';
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? `¥${min.toFixed(2)}` : `¥${min.toFixed(2)} - ¥${max.toFixed(2)}`;
});

watch(() => props.modelValue, (open) => {
  if (!open) return;
  index.value = 0;
  showAllAttributes.value = false;
  // 打开时跳到第一个有图的分组，避免默认停在空的“生成图”。
  if (!groups.value[tab.value].length) {
    tab.value = props.generatedImages.length ? 'generated' : props.collectedImages.length ? 'collected' : 'sku';
  }
  // 有推断的枚举属性时需要官方取值才能改，父级没给规则就在这里补一次
  if (estimatedEntries.value.some((entry) => entry.kind === 'attribute')) void loadRulesForPreview();
});
watch(tab, () => { index.value = 0; });

function step(delta: number) {
  if (!images.value.length) return;
  index.value = (index.value + delta + images.value.length) % images.value.length;
}
</script>

<template>
  <el-dialog v-model="visible" width="1060px" append-to-body class="preview-dialog" :show-close="true">
    <template #header>
      <div class="preview-head">
        <span class="preview-title">商品快速预览</span>
        <span v-if="ordinal" class="preview-ord">第 {{ ordinal }} 个商品<template v-if="totalCount"> · 共 {{ totalCount }} 个</template></span>
        <span class="preview-meta">生成图 {{ generatedImages.length }} · 采集图 {{ collectedImages.length }} · SKU 图 {{ skuImages.length }}</span>
      </div>
    </template>

    <div class="preview">
      <div class="preview-left">
        <el-tabs v-model="tab" class="preview-tabs">
          <el-tab-pane :label="`生成图 ${generatedImages.length}`" name="generated" />
          <el-tab-pane :label="`采集图 ${collectedImages.length}`" name="collected" />
          <el-tab-pane :label="`SKU图 ${skuImages.length}`" name="sku" />
        </el-tabs>
        <div class="stage">
          <el-button v-if="images.length > 1" circle class="nav prev" @click="step(-1)">‹</el-button>
          <el-image
            v-if="current"
            :src="imgSrc(current)"
            fit="contain"
            :preview-src-list="images"
            :initial-index="index"
            @error="imgError(current)"
          >
            <template #error>
              <div class="img-fail" @click="imgRetry(current)">
                <span>图片加载失败</span>
                <b>点此重试</b>
              </div>
            </template>
          </el-image>
          <el-empty v-else description="这一类还没有图片" :image-size="80" />
          <el-button v-if="images.length > 1" circle class="nav next" @click="step(1)">›</el-button>
        </div>
        <div class="thumbs">
          <el-image
            v-for="(url, position) in images"
            :key="url"
            :src="imgSrc(url)"
            fit="contain"
            :class="{ active: position === index }"
            @click="index = position"
            @error="imgError(url)"
          >
            <template #error>
              <div class="thumb-fail" @click.stop="imgRetry(url)">重试</div>
            </template>
          </el-image>
        </div>
        <div class="stage-foot">
          <span class="hint">← → 切换图片</span>
          <span class="hint">·</span>
          <el-button text size="small" :disabled="!totalCount || totalCount <= 1" @click="emit('prev')">上一个商品</el-button>
          <el-button text size="small" :disabled="!totalCount || totalCount <= 1" @click="emit('next')">下一个商品</el-button>
        </div>
      </div>

      <div class="preview-right">
        <div class="row">
          <div class="label">上架标题</div>
          <div class="value">{{ info?.title || '待生成' }}</div>
        </div>
        <div class="row">
          <div class="label">采集原标题</div>
          <div class="value muted">{{ sourceTitle || '—' }}</div>
        </div>
        <template v-if="hasResult">
          <div class="row">
            <div class="label">关键属性</div>
            <div class="attrs">
              <div class="attr"><span>商品类目</span><b>{{ info?.cid || '—' }}</b></div>
              <div v-for="attribute in shownAttributes" :key="`${attribute.name}-${attribute.value}`" class="attr">
                <span>{{ attribute.name }}</span><b>{{ attribute.value }}</b>
              </div>
              <div class="attr"><span>SKU</span><b>{{ skuCount }} 个</b></div>
              <div class="attr"><span>商品价格</span><b>{{ priceText }}</b></div>
            </div>
          </div>
          <div class="row">
            <div class="label">包装信息</div>
            <div class="attrs">
              <div class="attr"><span>尺寸</span><b>{{ packageSize }}</b></div>
              <div class="attr"><span>重量</span><b>{{ packageWeight }}</b></div>
            </div>
          </div>
          <div v-if="defaultedFields.length" class="row">
            <div class="label">模板兜底</div>
            <div class="value muted">{{ defaultedFields.length }} 项按模板默认值补齐：{{ defaultedText }}</div>
          </div>
          <div v-if="estimatedEntries.length" class="row">
            <div class="label">
              AI 推断 {{ estimatedEntries.length }} 项
              <span v-if="estimatedHighCount" class="est-badge">建议核对 {{ estimatedHighCount }}</span>
              <span class="est-tip">资料里没有、按商品常识选的官方取值；改完即生效</span>
            </div>
            <div class="est-list" v-loading="rulesLoading">
              <div v-for="entry in estimatedEntries" :key="entry.field" class="est-item">
                <span class="est-name" :title="entry.reason">{{ entry.name }}</span>
                <el-select
                  v-if="entry.kind === 'attribute' && ruleOf(entry.name)"
                  :model-value="valueOfAttribute(entry.name)"
                  size="small"
                  filterable
                  class="est-select"
                  @update:model-value="(value: any) => changeEstimated(entry.field, entry.name, String(value))"
                >
                  <el-option v-for="option in ruleOf(entry.name)!.values" :key="option.vid" :label="option.name" :value="option.name" />
                </el-select>
                <span v-else-if="entry.kind === 'sku'" class="est-value">{{ skuValueOf(entry.field) }}</span>
                <span v-else class="est-value">{{ valueOfAttribute(entry.name) || '—' }}</span>
                <el-tag size="small" :type="entry.impact === 'high' ? 'warning' : 'info'" effect="plain">
                  {{ entry.impact === 'high' ? '建议核对' : '可忽略' }}
                </el-tag>
              </div>
            </div>
          </div>
          <div class="row">
            <el-button v-if="attributes.length > 4" text type="primary" size="small" @click="showAllAttributes = !showAllAttributes">
              {{ showAllAttributes ? '收起属性' : `查看全部属性（${attributes.length}）` }}
            </el-button>
            <span class="complete" :class="{ bad: missingFields.length }">
              {{ missingFields.length ? `还差 ${missingFields.length} 项` : '属性完整' }}
            </span>
          </div>
          <el-alert v-if="missingFields.length" type="warning" :closable="false" class="missing">
            <template #title>
              <span class="missing-title">待补字段</span>
              <span class="missing-summary">{{ missingSummaryText }}</span>
            </template>
            <div class="missing-groups">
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
            </div>
          </el-alert>
        </template>

        <el-empty v-else description="还没有做 AI 处理，右侧只显示采集资料" :image-size="70">
          <p class="hint">采集图、原标题已在左侧；跑一次 AI 处理，标题、类目、属性、SKU 会一起生成（就是 Temu 规格）。</p>
        </el-empty>
      </div>
    </div>

    <template #footer>
      <div class="footer">
        <el-button @click="emit('detail')">打开完整详情</el-button>
        <el-button v-if="!hasResult && showProcess" type="primary" @click="emit('process')">开始 AI 处理</el-button>
        <el-button v-else type="primary" :disabled="confirmDisabled" @click="emit('confirm')">{{ confirmText || '确认无误并写入妙手未发布' }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.preview-head{display:flex;align-items:baseline;gap:12px}
.preview-title{font-size:15px;font-weight:600}
.preview-ord{font-size:12px;color:var(--el-text-color-regular)}
.preview-meta{font-size:12px;color:var(--el-text-color-secondary)}
.preview{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:18px}
.preview-left{min-width:0;display:flex;flex-direction:column;gap:10px}
.preview-tabs :deep(.el-tabs__header){margin-bottom:8px}
.stage{position:relative;display:flex;align-items:center;justify-content:center;background:var(--el-fill-color-light);border-radius:10px;height:360px;overflow:hidden}
.stage .el-image{width:100%;height:100%;display:block}
.stage :deep(.el-image__inner){object-fit:contain}
.stage :deep(.el-image__error),.stage :deep(.el-image__placeholder){width:100%;height:100%}
.stage .nav{position:absolute;top:50%;transform:translateY(-50%);z-index:2}
.stage .prev{left:10px}
.stage .next{right:10px}
.thumbs{display:flex;gap:8px;flex-wrap:wrap}
.thumbs .el-image{width:54px;height:54px;border-radius:6px;cursor:pointer;border:2px solid transparent;background:var(--el-fill-color);overflow:hidden}
.thumbs :deep(.el-image__inner){object-fit:contain}
.thumbs .el-image.active{border-color:var(--el-color-primary)}
.img-fail{display:flex;flex-direction:column;gap:4px;align-items:center;justify-content:center;width:100%;height:100%;
  font-size:12px;color:var(--el-text-color-secondary);cursor:pointer}
.img-fail b{font-weight:500;color:var(--el-color-primary)}
.thumb-fail{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:11px;
  color:var(--el-color-primary);background:var(--el-fill-color);cursor:pointer}
.preview-right{display:flex;flex-direction:column;gap:14px;min-width:0}
.row .label{font-size:12px;color:var(--el-text-color-secondary);margin-bottom:6px}
.row .value{font-size:13px;line-height:1.5}
.row .value.muted{color:var(--el-text-color-secondary)}
.row .value.warn{color:var(--el-color-warning)}
.est-badge{font-size:11px;color:var(--el-color-warning);background:var(--el-color-warning-light-9);border-radius:8px;padding:0 6px;margin-left:6px}
.est-tip{font-size:11px;color:var(--el-text-color-placeholder);margin-left:8px;font-weight:400}
.est-list{display:flex;flex-direction:column;gap:6px}
.est-item{display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 8px;background:var(--el-fill-color-light);border-radius:6px}
.est-name{flex:none;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--el-text-color-secondary)}
.est-select{flex:1;min-width:0}
.est-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--el-text-color-primary)}
.attrs{display:flex;flex-direction:column;gap:6px}
.attr{display:flex;justify-content:space-between;gap:12px;font-size:12px;padding:4px 8px;background:var(--el-fill-color-light);border-radius:6px}
.attr span{color:var(--el-text-color-secondary);flex:none}
.attr b{font-weight:500;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.complete{font-size:12px;color:var(--el-color-success);margin-left:8px}
.complete.bad{color:var(--el-color-warning)}
.missing{border-radius:8px}
.missing-title{font-size:12px}
.missing-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.missing-summary{font-size:12px;color:var(--el-text-color-secondary);margin-left:8px}
.missing-groups{display:flex;flex-direction:column;gap:8px;margin-top:6px}
.missing-group-head{display:flex;align-items:baseline;gap:6px}
.missing-group-name{font-size:12px;font-weight:600}
.missing-group-count{font-size:11px;color:var(--el-color-warning);background:var(--el-color-warning-light-9);border-radius:8px;padding:0 5px}
.missing-group-hint{font-size:11px;color:var(--el-text-color-placeholder)}
.footer{display:flex;justify-content:flex-end;gap:10px}
.hint{font-size:12px;color:var(--el-text-color-placeholder);margin:0}
.stage-foot{display:flex;align-items:center;gap:2px}
.stage-foot :deep(.el-button){padding:0 4px;height:22px}
@media(max-width:960px){.preview{grid-template-columns:1fr}}
</style>
