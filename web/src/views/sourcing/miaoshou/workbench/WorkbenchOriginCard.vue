<script setup lang="ts">
import { computed } from 'vue';
import type { MiaoshouOriginCountry } from '@/api/sourcing';

const props = defineProps<{
  result: Record<string, any> | null;
  countries: MiaoshouOriginCountry[];
}>();

const emit = defineEmits<{
  (event: 'set-origin', patch: { country?: string; province?: string }): void;
}>();

const countryCode = computed(() => String(props.result?.productOriginCountry ?? ''));
const provinceOptions = computed(() => props.countries.find((item) => item.code === countryCode.value)?.provinces ?? []);
const provinceModel = computed(() => String(props.result?.productOriginProvince ?? ''));
</script>

<template>
  <div class="card">
    <div class="card-head"><h4>产地</h4><span class="hint">产地为中国必须填省份</span></div>
    <div class="origin-row">
      <el-select
        :model-value="countryCode"
        size="small"
        filterable
        placeholder="国家/地区"
        :disabled="!result"
        @update:model-value="(value: any) => emit('set-origin', { country: value })"
      >
        <el-option v-for="country in countries" :key="country.code" :label="country.name" :value="country.code" />
        <el-option v-if="!countries.length && countryCode" :label="countryCode" :value="countryCode" />
      </el-select>
      <el-select
        :model-value="provinceModel"
        size="small"
        filterable
        clearable
        placeholder="省份"
        :disabled="!result || !provinceOptions.length"
        @update:model-value="(value: any) => emit('set-origin', { province: value ?? '' })"
      >
        <el-option v-for="province in provinceOptions" :key="province.code" :label="province.name" :value="province.code" />
      </el-select>
    </div>
  </div>
</template>

<style scoped>
.card{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.origin-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
