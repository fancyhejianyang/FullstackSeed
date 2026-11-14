<script setup lang="ts">
import type { SkuRow, TemuTemplate } from '../types';

defineProps<{
  skuRows: Array<{ key: string; sku: SkuRow }>;
  totalPrice: number;
  template: TemuTemplate | null;
}>();

const emit = defineEmits<{
  (event: 'add'): void;
  (event: 'remove', key: string): void;
  (event: 'copy-measures'): void;
  (event: 'apply-template-price', force: boolean): void;
  /** 价格被人工改过的 SKU，模板重算价格时默认跳过 */
  (event: 'manual-price', key: string): void;
}>();

function onPriceChange(row: { key: string; sku: SkuRow }, value: unknown) {
  row.sku.price = Number(value ?? 0).toFixed(2);
  emit('manual-price', row.key);
}
</script>

<template>
  <div class="card">
    <div class="card-head"><h4>SKU</h4><span class="hint">共 {{ skuRows.length }} 个 · 均价 ¥{{ totalPrice }}</span></div>
    <el-table :data="skuRows" size="small" empty-text="AI 转换后生成 SKU" max-height="240">
      <el-table-column label="SKU 图" width="64">
        <template #default="{ row }">
          <el-image v-if="row.sku.imgUrl" :src="row.sku.imgUrl" fit="cover" class="sku-img" />
          <span v-else class="hint">—</span>
        </template>
      </el-table-column>
      <el-table-column label="规格" min-width="110"><template #default="{ row }"><span class="mono">{{ row.key }}</span></template></el-table-column>
      <el-table-column label="货号" width="120">
        <template #default="{ row }"><el-input v-model="row.sku.itemNum" size="small" placeholder="货号" /></template>
      </el-table-column>
      <el-table-column label="价格" width="120">
        <template #default="{ row }">
          <el-input-number
            :model-value="Number(row.sku.price) || 0"
            size="small"
            :min="0"
            :precision="2"
            controls-position="right"
            @update:model-value="(value: any) => onPriceChange(row, value)"
          />
        </template>
      </el-table-column>
      <el-table-column label="尺寸 cm（长×宽×高）" width="230">
        <template #default="{ row }">
          <div class="size-row">
            <el-input v-model="row.sku.length" size="small" placeholder="长" />
            <el-input v-model="row.sku.width" size="small" placeholder="宽" />
            <el-input v-model="row.sku.height" size="small" placeholder="高" />
          </div>
        </template>
      </el-table-column>
      <el-table-column label="重量 g" width="100">
        <template #default="{ row }"><el-input v-model="row.sku.weight" size="small" placeholder="重量" /></template>
      </el-table-column>
      <el-table-column label="操作" width="90">
        <template #default="{ row }"><el-button text type="danger" size="small" @click="emit('remove', row.key)">删除</el-button></template>
      </el-table-column>
    </el-table>
    <div class="sku-foot">
      <el-button size="small" @click="emit('add')">+ 增加 SKU</el-button>
      <el-button size="small" @click="emit('copy-measures')">同首个 SKU 尺寸</el-button>
      <el-button size="small" :disabled="!template" @click="emit('apply-template-price', true)">按模板重算价格</el-button>
      <span class="hint">模板：{{ template ? `${template.pricing.mode} · 系数 ${template.pricing.coefficient}` : '未选模板' }}</span>
    </div>
  </div>
</template>

<style scoped>
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.sku-img{width:32px;height:32px;border-radius:4px}
.size-row{display:flex;gap:4px}
.size-row .el-input{width:64px}
.sku-foot{display:flex;align-items:center;gap:8px;margin-top:8px}
.mono{font-family:ui-monospace,monospace;font-size:11px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
