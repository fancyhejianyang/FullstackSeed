<script setup lang="ts">
import { ElMessage } from 'element-plus';
import type { SkuRow, TemuTemplate } from '../types';

const props = defineProps<{
  skuRows: Array<{ key: string; sku: SkuRow }>;
  totalPrice: number;
  template: TemuTemplate | null;
  /** skuKey → 规格名（白色/天蓝色…），来自转换结果的 saleAttributes */
  specNames?: Record<string, string>;
  /** 被标成估算的 SKU 尺寸/重量字段（货源没有尺寸时 AI 估的），界面要提示核对 */
  estimatedMeasures?: string[];
  /** 有生成图才允许「用生成图同步」SKU 图 */
  hasGeneratedImages?: boolean;
}>();

const emit = defineEmits<{
  (event: 'add'): void;
  (event: 'remove', key: string): void;
  (event: 'copy-measures'): void;
  (event: 'apply-template-price', force: boolean): void;
  /** 价格被人工改过的 SKU，模板重算价格时默认跳过 */
  (event: 'manual-price', key: string): void;
  /** 把生成图按顺序覆盖到每个 SKU 的图（overwrite=true 覆盖，false 只填空位） */
  (event: 'sync-images', overwrite: boolean): void;
}>();

function nameOf(key: string) {
  return props.specNames?.[key] || key;
}

function onPriceChange(row: { key: string; sku: SkuRow }, value: unknown) {
  row.sku.price = Number(value ?? 0).toFixed(2);
  emit('manual-price', row.key);
}

/** Temu 全托至少要有 1 个 SKU，删到空会让后续校验无法通过，直接拦住 */
function onRemove(row: { key: string; sku: SkuRow }) {
  if (props.skuRows.length <= 1) {
    ElMessage.warning('至少保留 1 个 SKU');
    return;
  }
  emit('remove', row.key);
}
</script>

<template>
  <div class="sku-tab">
    <!-- 包装资料：与妙手一致，先按 SKU 逐条核对长宽高与重量，再谈价格 -->
    <div class="card">
      <div class="card-head">
        <h4>包装资料</h4>
        <div class="head-right">
          <el-button
            size="small"
            type="primary"
            plain
            :disabled="skuRows.length < 2"
            @click="emit('copy-measures')"
          >
            把第 1 行同步给全部
          </el-button>
          <span class="hint">共 {{ skuRows.length }} 条 · 单位 cm / g</span>
        </div>
      </div>
      <!-- 货源没给尺寸时，这里的数字是模型按同类商品估的，不能当采集数据用 -->
      <el-alert
        v-if="estimatedMeasures?.length"
        class="estimate-tip"
        type="warning"
        :closable="false"
        show-icon
      >
        <template #title>
          这组尺寸 / 重量共 {{ estimatedMeasures.length }} 项是 <b>AI 估算</b>的（货源资料里没有尺寸重量），写入前请按实物核对
        </template>
      </el-alert>
      <el-table :data="skuRows" size="small" empty-text="AI 处理后生成包装尺寸" max-height="260">
        <el-table-column label="SKU" min-width="140">
          <template #default="{ row }">
            <div class="sku-name">
              <el-image v-if="row.sku.imgUrl" :src="row.sku.imgUrl" fit="cover" class="sku-img" />
              <span>{{ nameOf(row.key) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="长（cm）" width="110">
          <template #default="{ row }"><el-input v-model="row.sku.length" size="small" placeholder="长" /></template>
        </el-table-column>
        <el-table-column label="宽（cm）" width="110">
          <template #default="{ row }"><el-input v-model="row.sku.width" size="small" placeholder="宽" /></template>
        </el-table-column>
        <el-table-column label="高（cm）" width="110">
          <template #default="{ row }"><el-input v-model="row.sku.height" size="small" placeholder="高" /></template>
        </el-table-column>
        <el-table-column label="重量（g）" width="110">
          <template #default="{ row }"><el-input v-model="row.sku.weight" size="small" placeholder="重量" /></template>
        </el-table-column>
        <el-table-column label="操作" width="80">
          <template #default="{ row }">
            <el-button text type="danger" size="small" @click="onRemove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="card-foot">
        <span class="hint">同一套包装通常一致：先填第 1 行，点右上「把第 1 行同步给全部」一次铺完（会覆盖下面已填的值）；留空按模板默认包装兜底</span>
      </div>
    </div>

    <!-- SKU 明细：货号与价格，价格必须人工确认 -->
    <div class="card">
      <div class="card-head">
        <h4>SKU</h4>
        <span class="hint">共 {{ skuRows.length }} 个 · 均价 ¥{{ totalPrice }}</span>
      </div>
      <el-table :data="skuRows" size="small" empty-text="AI 处理后生成 SKU">
        <el-table-column label="SKU 图" width="64">
          <template #default="{ row }">
            <el-image v-if="row.sku.imgUrl" :src="row.sku.imgUrl" fit="cover" class="sku-img" />
            <span v-else class="hint">—</span>
          </template>
        </el-table-column>
        <el-table-column label="规格" min-width="120">
          <template #default="{ row }"><span>{{ nameOf(row.key) }}</span></template>
        </el-table-column>
        <el-table-column label="货号" width="180">
          <template #default="{ row }"><el-input v-model="row.sku.itemNum" size="small" placeholder="货号" /></template>
        </el-table-column>
        <el-table-column label="价格" width="150">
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
        <el-table-column label="操作" width="80">
          <template #default="{ row }">
            <el-button text type="danger" size="small" @click="onRemove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="card-foot">
        <el-button size="small" @click="emit('add')">+ 增加 SKU</el-button>
        <el-button size="small" :disabled="!template" @click="emit('apply-template-price', true)">按模板重算价格</el-button>
        <el-tooltip placement="top" :disabled="Boolean(hasGeneratedImages)" content="先生成商品图，再用生成图替换 SKU 图">
          <span>
            <el-button size="small" :disabled="!hasGeneratedImages" @click="emit('sync-images', true)">用生成图同步 SKU 图</el-button>
          </span>
        </el-tooltip>
        <span class="hint">模板：{{ template ? `${template.pricing.mode} · 系数 ${template.pricing.coefficient}` : '未选模板' }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sku-tab{display:flex;flex-direction:column;gap:12px;min-width:0}
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px;background:var(--el-bg-color)}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
.head-right{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end}
.estimate-tip{margin-bottom:8px;padding:6px 10px}
.card-head h4{margin:0;font-size:13px}
.card-foot{display:flex;align-items:center;gap:8px;margin-top:10px}
.sku-name{display:flex;align-items:center;gap:8px;min-width:0}
.sku-img{width:32px;height:32px;border-radius:4px;flex:none}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
