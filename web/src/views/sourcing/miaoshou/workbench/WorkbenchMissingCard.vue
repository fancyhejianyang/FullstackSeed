<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { groupMissingFields, missingLabel, missingSummary } from '../labels';
import { describeEstimatedFields, type EstimatedUpdate } from './estimated-fields';
import { useCollapseSelectOnScroll } from './collapse-select-on-scroll';

const props = defineProps<{
  /** 还没做 AI 转换时不显示缺项表，改为引导文案 */
  hasResult: boolean;
  fields: string[];
  /** AI 推断出来的取值：不阻止写入，但要让运营知道哪些不是采集来的 */
  estimated?: string[];
  /** 转换结果：用来回显推断项当前取值，改完立即生效 */
  result?: Record<string, any> | null;
  /** 类目官方属性规则：给推断项提供官方取值下拉 */
  rules?: Array<{ pid: number; name: string; values?: Array<{ vid: number; name: string }> }> | null;
  rulesLoading?: boolean;
}>();

const emit = defineEmits<{
  (event: 'update-attribute', payload: EstimatedUpdate): void;
}>();

/** 资料列滚动时收起展开的下拉：避免面板跟着按钮滚出卡片后压住页头 */
const rootEl = ref<HTMLElement | null>(null);
const { resetToken, attach, onVisibleChange } = useCollapseSelectOnScroll();
onMounted(() => { attach(rootEl.value?.closest('.pane-form') as HTMLElement | null); });

const groups = computed(() => groupMissingFields(props.fields ?? []));
const summary = computed(() => missingSummary(props.fields ?? []));
const estimatedEntries = computed(() => describeEstimatedFields(props.estimated ?? []));
/** 高影响项（风格/图案/主题这类影响搜索曝光）数量，给「建议核对」计数 */
const estimatedHighCount = computed(() => estimatedEntries.value.filter((entry) => entry.impact === 'high').length);

/** 属性规则按 pid 去重：妙手同一 pid 会重复引用（封面材质/填充材料/内衬材质），不去重下拉会重复 */
const productRules = computed(() => {
  const seen = new Map<number, { pid: number; name: string; values: Array<{ vid: number; name: string }> }>();
  for (const rule of props.rules ?? []) {
    if (!rule || !rule.name || seen.has(rule.pid)) continue;
    seen.set(rule.pid, { pid: rule.pid, name: rule.name, values: rule.values ?? [] });
  }
  return [...seen.values()];
});
function ruleOf(name: string) {
  return productRules.value.find((rule) => rule.name === name) ?? null;
}
function valueOfAttribute(name: string): string {
  const list = Array.isArray(props.result?.attributes) ? (props.result!.attributes as Record<string, any>[]) : [];
  return String(list.find((item) => String(item?.name ?? '') === name)?.value ?? '');
}
/** 包装度量推断项：值在 SKU 页签里改，这里只展示第一个 SKU 的取值 */
function skuValueOf(field: string): string {
  const key = /\.([A-Za-z]+)$/.exec(field)?.[1];
  const map = props.result?.skuMap;
  if (!key || !map || typeof map !== 'object') return '—';
  const sku = Object.values(map as Record<string, any>)[0];
  const value = sku?.[key];
  if (value === null || value === undefined || value === '') return '—';
  return `${value}${key === 'weight' ? ' g' : ' cm'}`;
}
function changeEstimated(field: string, name: string, valueName: string) {
  const rule = ruleOf(name);
  const option = rule?.values.find((item) => item.name === valueName);
  if (!rule || !option) return;
  emit('update-attribute', { field, name, pid: rule.pid, vid: option.vid, value: option.name });
}
</script>

<template>
  <div ref="rootEl" class="card">
    <div class="card-head">
      <h4>缺失项</h4>
      <span class="hint">{{ fields.length ? '补齐后才允许写入' : hasResult ? '可直接写入（价格仍需人工确认）' : '还没做 AI 处理' }}</span>
    </div>
    <div v-if="!hasResult" class="hint">点右上角「AI 处理（生成 Temu 规格）」，属性、类目、包装尺寸都会按类目规则自动填好。</div>
    <template v-else-if="fields.length">
      <div class="hint" style="margin-bottom:6px">{{ summary }}</div>
      <div v-for="group in groups" :key="group.key" class="missing-group">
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
    <div v-else class="hint ok">没有缺失项，可以写入</div>

    <!-- AI 推断：资料里没有、按商品常识择的官方取值。直接在这里改成正确枚举，改完即生效 -->
    <div v-if="hasResult && estimatedEntries.length" class="estimated">
      <div class="estimated-head">
        <span>AI 推断 {{ estimatedEntries.length }} 项</span>
        <span v-if="estimatedHighCount" class="est-badge">建议核对 {{ estimatedHighCount }}</span>
        <span class="hint">资料里没有、按商品常识选的官方取值；改完即生效</span>
      </div>
      <div v-loading="rulesLoading" class="est-list">
        <div v-for="entry in estimatedEntries" :key="entry.field" class="est-item">
          <span class="est-name" :title="entry.reason">{{ entry.name }}</span>
          <el-select
            v-if="entry.kind === 'attribute' && ruleOf(entry.name)"
            :key="`${entry.field}-${resetToken}`"
            :model-value="valueOfAttribute(entry.name)"
            size="small"
            filterable
            class="est-select"
            @update:model-value="(value: any) => changeEstimated(entry.field, entry.name, String(value))"
            @visible-change="(visible: boolean) => onVisibleChange(entry.field, visible)"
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
  </div>
</template>

<style scoped>
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px;background:var(--el-bg-color)}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.missing-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.missing-group{margin-bottom:8px}
.missing-group:last-child{margin-bottom:0}
.missing-group-head{display:flex;align-items:baseline;gap:6px}
.missing-group-name{font-size:12px;font-weight:600}
.missing-group-count{font-size:11px;color:var(--el-color-warning);background:var(--el-color-warning-light-9);border-radius:8px;padding:0 5px}
.missing-group-hint{font-size:11px;color:var(--el-text-color-placeholder)}
.estimated{margin-top:10px;padding-top:10px;border-top:1px dashed var(--el-border-color-lighter)}
.estimated-head{display:flex;align-items:baseline;gap:8px;margin-bottom:8px;font-size:12px;color:var(--el-color-warning);font-weight:600}
.estimated-head .hint{font-weight:400}
.est-badge{font-size:11px;color:var(--el-color-warning);background:var(--el-color-warning-light-9);border-radius:8px;padding:0 6px;font-weight:400}
.est-list{display:flex;flex-direction:column;gap:6px;min-height:20px}
.est-item{display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 8px;background:var(--el-fill-color-light);border-radius:6px}
.est-name{flex:none;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--el-text-color-secondary)}
.est-select{flex:1;min-width:0}
.est-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--el-text-color-primary)}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
.hint.ok{color:var(--el-color-success)}
</style>
