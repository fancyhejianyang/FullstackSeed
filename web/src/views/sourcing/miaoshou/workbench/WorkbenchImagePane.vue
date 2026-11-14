<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = defineProps<{
  generatedImages: string[];
  collectedImages: string[];
  skuImages: string[];
  /** 商品首图，缩略图上会打「主图」角标 */
  mainImageUrl: string;
  /** 只有 AI 转换后才允许设主图（还没生成时没有 imgUrls 可改） */
  canSetMain: boolean;
}>();

const emit = defineEmits<{
  (event: 'set-main', url: string): void;
  (event: 'edit', url: string): void;
}>();

/** 当前图片分组由父组件控制（选商品时默认停在采集图、上传后跳到生成图） */
const tab = defineModel<'generated' | 'collected' | 'sku'>('tab', { default: 'generated' });
const index = ref(0);

const groups = computed(() => ({
  generated: props.generatedImages,
  collected: props.collectedImages,
  sku: props.skuImages,
}));
const tabImages = computed<string[]>(() => groups.value[tab.value] ?? []);
/** 当前分组为空时回退到任意有图的分组，避免整块区域空白。 */
const currentImage = computed(() => {
  const fromTab = tabImages.value[index.value] ?? tabImages.value[0];
  return fromTab ?? props.generatedImages[0] ?? props.collectedImages[0] ?? props.skuImages[0] ?? '';
});

watch(tab, () => { index.value = 0; });

function step(delta: number) {
  if (!tabImages.value.length) return;
  index.value = (index.value + delta + tabImages.value.length) % tabImages.value.length;
}

/** 切商品/重写记录时把查看位置归零；tab 用 v-model，查看位置用方法控制 */
function resetView() {
  index.value = 0;
}

defineExpose({ resetView });
</script>

<template>
  <div class="pane-images">
    <el-tabs v-model="tab" class="image-tabs">
      <el-tab-pane :label="`生成图 ${generatedImages.length}`" name="generated" />
      <el-tab-pane :label="`采集图 ${collectedImages.length}`" name="collected" />
      <el-tab-pane :label="`SKU图 ${skuImages.length}`" name="sku" />
    </el-tabs>
    <div class="main-image">
      <el-image v-if="currentImage" :src="currentImage" fit="contain" :preview-src-list="tabImages.length ? tabImages : [currentImage]" />
      <div v-else class="main-empty">还没有图片，可上传商品图或先做 AI 处理</div>
    </div>
    <div class="thumbs">
      <div v-for="(url, position) in tabImages" :key="url" class="thumb" :class="{ active: position === index, main: url === mainImageUrl }">
        <el-image :src="url" fit="cover" @click="index = position" />
        <div class="thumb-actions">
          <el-button v-if="canSetMain" text size="small" @click="emit('set-main', url)">主图</el-button>
          <el-button text size="small" @click="emit('edit', url)">编辑</el-button>
        </div>
      </div>
      <div v-if="!tabImages.length" class="thumb-empty">这一类还没有图片</div>
    </div>
    <p class="hint">点缩略图查看大图；「主图」设为商品首图，编辑可框选裁剪、上传替换或交给 AI 重做。</p>
  </div>
</template>

<style scoped>
.pane-images{display:flex;flex-direction:column;gap:10px;min-width:0}
.image-tabs :deep(.el-tabs__header){margin-bottom:6px}
.main-image{height:300px;background:var(--el-fill-color-light);border-radius:10px;display:flex;align-items:center;justify-content:center;overflow:hidden}
.main-image .el-image{max-width:100%;max-height:100%}
.main-empty{color:var(--el-text-color-placeholder);font-size:12px}
.thumbs{display:flex;gap:8px;flex-wrap:wrap}
.thumb{position:relative;width:62px}
.thumb .el-image{width:62px;height:62px;border-radius:6px;cursor:pointer;border:2px solid transparent}
.thumb.active .el-image{border-color:var(--el-color-primary)}
.thumb.main::after{content:'主图';position:absolute;top:2px;left:2px;font-size:10px;line-height:1;padding:2px 4px;border-radius:4px;background:var(--el-color-primary);color:#fff}
.thumb-actions{display:flex;justify-content:center}
.thumb-actions :deep(.el-button){padding:0;height:18px;font-size:11px}
.thumb-empty{font-size:12px;color:var(--el-text-color-placeholder)}
.hint{font-size:12px;color:var(--el-text-color-secondary);margin:0}
</style>
