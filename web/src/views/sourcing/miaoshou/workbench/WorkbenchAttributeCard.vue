<script setup lang="ts">
import { computed } from 'vue';
import type { CategoryRulePayload, TemuTemplate } from '../types';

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

const requiredRules = computed(() => (props.rules?.productAttributeRules ?? []).filter((rule) => rule.required));
const resolvedRequired = computed(() => {
  const selected = new Set<number>((props.result?.attributes ?? []).map((item: any) => Number(item.pid)));
  return requiredRules.value.filter((rule) => selected.has(rule.pid)).length;
});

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
            @change="onChange(rule.pid, $event)"
          >
            <el-option v-for="value in rule.values" :key="value.vid" :label="value.name" :value="value.vid" />
          </el-select>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.field{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;align-items:center;margin-bottom:8px}
.field label{font-size:12px;color:var(--el-text-color-secondary)}
.field-body{display:flex;align-items:center;gap:8px;min-width:0}
.required{color:var(--el-color-danger);margin-left:2px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
