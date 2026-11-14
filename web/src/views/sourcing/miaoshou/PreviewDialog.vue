<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { groupMissingFields, missingLabel, missingSummary } from './labels';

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
}>();const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'confirm'): void;
  (event: 'detail'): void;
  (event: 'prev'): void;
  (event: 'next'): void;
  (event: 'process'): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const tab = ref<'generated' | 'collected' | 'sku'>('generated');
const index = ref(0);
const showAllAttributes = ref(false);

const groups = computed(() => ({
  generated: props.generatedImages,
  collected: props.collectedImages,
  sku: props.skuImages,
}));
const images = computed(() => groups.value[tab.value] ?? []);
const current = computed(() => images.value[index.value] ?? images.value[0] ?? '');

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
          <el-image v-if="current" :src="current" fit="contain" :preview-src-list="images" :initial-index="index" />
          <el-empty v-else description="这一类还没有图片" :image-size="80" />
          <el-button v-if="images.length > 1" circle class="nav next" @click="step(1)">›</el-button>
        </div>
        <div class="thumbs">
          <el-image
            v-for="(url, position) in images"
            :key="url"
            :src="url"
            fit="cover"
            :class="{ active: position === index }"
            @click="index = position"
          />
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

        <el-empty v-else description="还没有做 AI 转换，右侧只显示采集资料" :image-size="70">
          <p class="hint">采集图、原标题已在左侧；标题、类目、属性、SKU 要跑一次 AI 转换才会生成。</p>
        </el-empty>
      </div>
    </div>

    <template #footer>
      <div class="footer">
        <el-button @click="emit('detail')">打开完整详情</el-button>
        <el-button v-if="!hasResult && showProcess" type="primary" @click="emit('process')">开始 AI 转换</el-button>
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
.stage .el-image{max-width:100%;max-height:100%}
.stage .nav{position:absolute;top:50%;transform:translateY(-50%);z-index:2}
.stage .prev{left:10px}
.stage .next{right:10px}
.thumbs{display:flex;gap:8px;flex-wrap:wrap}
.thumbs .el-image{width:54px;height:54px;border-radius:6px;cursor:pointer;border:2px solid transparent}
.thumbs .el-image.active{border-color:var(--el-color-primary)}
.preview-right{display:flex;flex-direction:column;gap:14px;min-width:0}
.row .label{font-size:12px;color:var(--el-text-color-secondary);margin-bottom:6px}
.row .value{font-size:13px;line-height:1.5}
.row .value.muted{color:var(--el-text-color-secondary)}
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
