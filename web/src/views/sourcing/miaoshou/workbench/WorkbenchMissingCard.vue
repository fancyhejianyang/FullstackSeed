<script setup lang="ts">
import { computed } from 'vue';
import { groupMissingFields, missingLabel, missingSummary } from '../labels';

const props = defineProps<{
  /** 还没做 AI 转换时不显示缺项表，改为引导文案 */
  hasResult: boolean;
  fields: string[];
}>();

const groups = computed(() => groupMissingFields(props.fields ?? []));
const summary = computed(() => missingSummary(props.fields ?? []));
</script>

<template>
  <div class="card">
    <div class="card-head"><h4>缺失项</h4><span class="hint">补齐后才允许写入</span></div>
    <div v-if="!hasResult" class="hint">先做一次 AI 转换，缺项会列在这里。</div>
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
    <div v-else class="hint ok">没有缺失项</div>
  </div>
</template>

<style scoped>
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.missing-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.missing-group{margin-bottom:8px}
.missing-group:last-child{margin-bottom:0}
.missing-group-head{display:flex;align-items:baseline;gap:6px}
.missing-group-name{font-size:12px;font-weight:600}
.missing-group-count{font-size:11px;color:var(--el-color-warning);background:var(--el-color-warning-light-9);border-radius:8px;padding:0 5px}
.missing-group-hint{font-size:11px;color:var(--el-text-color-placeholder)}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
.hint.ok{color:var(--el-color-success)}
</style>
