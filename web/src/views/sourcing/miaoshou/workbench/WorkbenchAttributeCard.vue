<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { CategoryRulePayload, TemuTemplate } from '../types';
import { useCollapseSelectOnScroll } from './collapse-select-on-scroll';

const props = defineProps<{
  /** 转换结果；属性变化由父组件写回，这里只负责展示与收集选择 */
  result: Record<string, any> | null;
  rules: CategoryRulePayload | null;
  rulesLoading: boolean;
  template: TemuTemplate | null;
}>();

const emit = defineEmits<{
  (event: 'change', pid: number, vids: number[]): void;
}>();

/** 属性面板默认收起：只显示"共 N 项 · 已填写 M 项"和已选值，点「编辑属性」才展开下拉 */
const open = ref(false);

/**
 * 滚动时收起已展开的下拉：否则按钮被滚出卡片后，面板还悬在页面上方压住页头。
 * 两层滚动都要盯：卡片内的属性列表、外层资料列。
 */
const rootEl = ref<HTMLElement | null>(null);
const { resetToken, attach, collapse, onVisibleChange } = useCollapseSelectOnScroll();
// 属性列表只在展开后才存在，所以它的滚动监听直接写在模板上，外层资料列在这里挂
onMounted(() => { attach(rootEl.value?.closest('.pane-form') as HTMLElement | null); });

const productRules = computed(() => props.rules?.productAttributeRules ?? []);
const filledCount = computed(() => (Array.isArray(props.result?.attributes) ? props.result!.attributes.length : 0));

/** 多选属性（chooseMaxNum > 1）取整组 vid，单选属性只取第一个 */
function attributeModel(pid: number): number[] {
  return (props.result?.attributes ?? [])
    .filter((item: any) => Number(item.pid) === pid)
    .map((item: any) => Number(item.vid));
}

function onChange(pid: number, value: unknown) {
  const list = Array.isArray(value)
    ? value
    : value === null || value === undefined
      ? []
      : [value];
  emit('change', pid, list.map(Number));
}
</script>

<template>
  <div ref="rootEl" class="card" :class="{ open: Boolean(result) && open }">
    <div class="card-head">
      <h4>商品属性</h4>
      <div class="head-right">
        <span v-if="result" class="hint">共 {{ productRules.length }} 项 · 已填写 {{ filledCount }} 项</span>
        <el-button v-if="result" text type="primary" size="small" @click="open = !open">
          {{ open ? '收起属性' : '编辑属性' }}
        </el-button>
      </div>
    </div>
    <div v-if="rulesLoading" class="hint">读取类目官方属性…</div>
    <div v-else-if="!result" class="hint">先做一次 AI 处理（生成 Temu 规格），属性下拉会按类目官方规则加载。</div>
    <template v-else>
      <div v-if="!open" class="chips">
        <span v-for="item in result.attributes ?? []" :key="item.pid" class="chip">
          {{ item.name }}<b>{{ item.value }}</b>
        </span>
        <span v-if="!(result.attributes ?? []).length" class="hint">还没有属性值，点右上角「编辑属性」逐项选择。</span>
      </div>
      <template v-else>
        <!-- 展开后给列表单独一条滚动条：滚动属性时下面的产地/缺项卡片不动，页面也不被撑高 -->
        <div class="attr-scroll" @scroll.passive="collapse">
          <div v-for="rule in productRules" :key="rule.pid" class="field">
            <label>{{ rule.name }}<span v-if="rule.required" class="required">*</span></label>
            <div class="field-body">
              <el-select
                :key="`${rule.pid}-${resetToken}`"
                :model-value="rule.chooseMaxNum && rule.chooseMaxNum > 1 ? attributeModel(rule.pid) : (attributeModel(rule.pid)[0] ?? null)"
                size="small"
                clearable
                filterable
                :multiple="Boolean(rule.chooseMaxNum && rule.chooseMaxNum > 1)"
                placeholder="按妙手官方枚举选择"
                style="width:100%"
                @change="onChange(rule.pid, $event)"
                @visible-change="(visible: boolean) => onVisibleChange(rule.pid, visible)"
              >
                <el-option v-for="value in rule.values" :key="value.vid" :label="value.name" :value="value.vid" />
              </el-select>
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px;background:var(--el-bg-color);
  display:flex;flex-direction:column;min-height:0}
/* 展开时占满右侧列剩余高度，多出来的属性在卡片内滚动，不把下面的卡片顶下去 */
.card.open{flex:1 1 auto;min-height:220px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px;flex:none}
.card-head h4{margin:0;font-size:13px}
.head-right{display:flex;align-items:center;gap:8px}
.head-right :deep(.el-button){padding:0;height:18px}
.field{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;align-items:center;margin-bottom:8px}
.field label{font-size:12px;color:var(--el-text-color-secondary)}
.field-body{display:flex;align-items:center;gap:8px;min-width:0}
.required{color:var(--el-color-danger);margin-left:2px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
/* 属性列表独立滚动区：高度有上限，超出在卡片内滚，不把整页撑长 */
.attr-scroll{flex:1 1 auto;min-height:0;max-height:min(52vh,500px);overflow-y:auto;overscroll-behavior:contain;padding-right:6px}
.attr-scroll::-webkit-scrollbar{width:8px}
.attr-scroll::-webkit-scrollbar-thumb{background:var(--el-border-color);border-radius:4px}
.attr-scroll::-webkit-scrollbar-thumb:hover{background:var(--el-text-color-placeholder)}
.attr-scroll::-webkit-scrollbar-track{background:transparent}
.attr-scroll .field:last-child{margin-bottom:0}
.chip{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:6px;font-size:12px;
  color:var(--el-text-color-secondary);background:var(--el-fill-color-light)}
.chip b{font-weight:500;color:var(--el-text-color-primary)}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
