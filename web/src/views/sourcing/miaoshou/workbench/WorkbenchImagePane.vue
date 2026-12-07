<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useImageRetry, toSiteUrl } from './image-retry';

const props = defineProps<{
  generatedImages: string[];
  collectedImages: string[];
  skuImages: string[];
  /** 商品首图，缩略图上会打「主图」角标 */
  mainImageUrl: string;
  /** 有图就可以设首图；还没 AI 处理时父组件会先暂存，处理完再置顶 */
  canSetMain: boolean;
}>();

const emit = defineEmits<{
  (event: 'set-main', url: string): void;
  (event: 'edit', url: string): void;
  (event: 'delete', url: string): void;
  (event: 'upload'): void;
}>();

/** 当前图片分组由父组件控制（选商品时默认停在采集图、上传后跳到生成图） */
const tab = defineModel<'generated' | 'collected' | 'sku'>('tab', { default: 'generated' });
const index = ref(0);

const groups = computed(() => ({
  generated: props.generatedImages,
  collected: props.collectedImages,
  sku: props.skuImages,
}));
const groupList = computed(() => [
  { key: 'generated' as const, label: '商品图', count: props.generatedImages.length },
  { key: 'collected' as const, label: '采集图', count: props.collectedImages.length },
  { key: 'sku' as const, label: 'SKU图', count: props.skuImages.length },
]);
const emptyText = computed(() =>
  tab.value === 'generated'
    ? '还没有生成图：点右上角「AI 生成套图」，或在自动化设置里打开「自动生成图片」'
    : tab.value === 'sku'
      ? '没有 SKU 图：AI 处理后会按颜色补，也可以自己上传'
      : '这一类还没有图片',
);
const tabImages = computed<string[]>(() => groups.value[tab.value] ?? []);
/** 当前分组为空时回退到任意有图的分组，避免整块区域空白。 */
const currentImage = computed(() => {
  const fromTab = tabImages.value[index.value] ?? tabImages.value[0];
  return fromTab ?? props.generatedImages[0] ?? props.collectedImages[0] ?? props.skuImages[0] ?? '';
});
const positionText = computed(() =>
  tabImages.value.length ? `${index.value + 1} / ${tabImages.value.length}` : '0 / 0',
);

watch(tab, () => { index.value = 0; });
// 删图后当前下标可能落到末尾之外，收回到最后一张，否则位置会显示成 "5 / 4"
watch(tabImages, (list) => {
  if (index.value >= list.length) index.value = Math.max(0, list.length - 1);
});

/** 图床偶发失败自动重拉两次，仍失败才显示「点此重试」 */
const { srcOf: imgSrc, failed, onError: imgError, retry: imgRetry } = useImageRetry();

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
    <!-- 分组用文本+数量而不是页签，和妙手编辑弹窗的「商品图 9 / 采集图 18 / SKU图 3」一致 -->
    <div class="pane-head">
      <div class="groups">
        <button
          v-for="group in groupList"
          :key="group.key"
          type="button"
          class="group"
          :class="{ active: tab === group.key }"
          @click="tab = group.key"
        >
          {{ group.label }}<b>{{ group.count }}</b>
        </button>
      </div>
      <span class="position">{{ positionText }}</span>
    </div>

    <div class="main-image">
      <el-image
        v-if="currentImage"
        :src="imgSrc(currentImage)"
        fit="contain"
        :preview-src-list="tabImages.length ? tabImages.map(toSiteUrl) : [toSiteUrl(currentImage)]"
        @error="imgError(currentImage)"
      >
        <template #error>
          <div class="img-fail" @click="imgRetry(currentImage)">
            <span>图片加载失败</span>
            <b>点此重试</b>
          </div>
        </template>
      </el-image>
      <div v-else class="main-empty">{{ emptyText }}</div>
      <button v-if="tabImages.length > 1" type="button" class="nav prev" @click="step(-1)">‹</button>
      <button v-if="tabImages.length > 1" type="button" class="nav next" @click="step(1)">›</button>
    </div>

    <div class="thumbs">
      <div
        v-for="(url, position) in tabImages"
        :key="url"
        class="thumb"
        :class="{ active: position === index, main: url === mainImageUrl }"
      >
        <img
          v-if="!failed(url)"
          class="thumb-img"
          :src="imgSrc(url)"
          alt=""
          @click="index = position"
          @error="imgError(url)"
        />
        <div v-else class="thumb-fail" @click.stop="imgRetry(url)">重试</div>
        <span class="thumb-index">{{ position + 1 }}</span>
      </div>
      <div v-if="!tabImages.length" class="thumb-empty">{{ emptyText }}</div>
    </div>

    <!-- 主图/编辑放到工具栏操作「当前这张」，不再每张缩略图下面各挂一行按钮：
         那一行按钮会把图片区顶高，缩略图底部被容器裁掉，看起来像"图没显示全" -->
    <div class="pane-foot">
      <el-button size="small" @click="emit('upload')">上传图片</el-button>
      <el-tooltip placement="top" :disabled="Boolean(currentImage)" content="当前分组还没有图片，先选或上传一张">
        <span>
          <el-button size="small" :disabled="!currentImage || !canSetMain" @click="emit('set-main', currentImage)">设为首图</el-button>
        </span>
      </el-tooltip>
      <el-button size="small" :disabled="!currentImage" @click="emit('edit', currentImage)">编辑当前图</el-button>
      <el-tooltip placement="top" :disabled="tab !== 'sku'" content="SKU 图挂在规格行上，要删请到 SKU 页签删掉该规格">
        <span>
          <el-button
            size="small"
            type="danger"
            plain
            :disabled="!currentImage || tab === 'sku'"
            @click="emit('delete', currentImage)"
          >
            删除当前图
          </el-button>
        </span>
      </el-tooltip>
      <el-tooltip placement="top" content="采集图含主图、详情描述图、颜色图；写入妙手只用首图 + 生成图（最多 8 张）">
        <span class="help">?</span>
      </el-tooltip>
    </div>
  </div>
</template>

<style scoped>
/* 整块占满左栏高度：主图吃掉剩余空间，缩略图和工具栏固定高度，
   这样底部不会再被容器裁掉（之前主图写死 340px，一挤就把缩略图顶出去） */
.pane-images{display:flex;flex-direction:column;gap:10px;min-width:0;height:100%;min-height:0}
.pane-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px}
.groups{display:flex;align-items:center;gap:18px}
.group{position:relative;border:0;background:none;padding:0 0 6px;cursor:pointer;font-size:13px;
  color:var(--el-text-color-regular)}
.group b{margin-left:4px;font-weight:400;font-size:12px;color:var(--el-text-color-placeholder)}
.group:hover{color:var(--el-color-primary)}
.group.active{color:var(--el-color-primary);font-weight:500}
.group.active b{color:var(--el-color-primary)}
.group.active::after{content:'';position:absolute;left:0;right:0;bottom:0;height:2px;border-radius:2px;background:var(--el-color-primary)}
.position{font-size:12px;color:var(--el-text-color-placeholder)}
.main-image{position:relative;flex:1 1 auto;min-height:120px;background:#fff;border:1px solid var(--el-border-color-lighter);
  border-radius:10px;display:flex;align-items:center;justify-content:center;overflow:hidden}
.main-image .el-image{width:100%;height:100%;display:block}
.main-image :deep(.el-image__inner){object-fit:contain!important;object-position:center;background:#fff}
.main-empty{color:var(--el-text-color-placeholder);font-size:12px}
.nav{position:absolute;top:50%;transform:translateY(-50%);width:26px;height:26px;border:0;border-radius:50%;
  background:rgba(0,0,0,.35);color:#fff;font-size:16px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}
.nav.prev{left:10px}
.nav.next{right:10px}
/* 缩略图先按容器宽度平分（6 张刚好铺满一行、不会被右边缘切掉）；
   超过 6 张才退化成最小 56px + 横向滚动，避免把 18 张采集图压成一条细线 */
.thumbs{flex:none;display:flex;gap:8px;flex-wrap:nowrap;align-items:flex-start;
  overflow-x:auto;overflow-y:hidden;padding-bottom:2px}
.thumbs::-webkit-scrollbar{height:6px}
.thumbs::-webkit-scrollbar-thumb{background:var(--el-border-color);border-radius:3px}
.thumb{position:relative;flex:1 1 0;min-width:56px;max-width:84px;padding-top:10px}
/* 用原生 img + contain：整张图缩进框内，不裁切、不放大（el-image 在部分场景会被外部样式改成 cover） */
.thumb-img{display:block;width:100%;height:auto;aspect-ratio:1/1;border-radius:6px;cursor:pointer;
  border:2px solid transparent;background:#fff;object-fit:contain;object-position:center}
.thumb.active .thumb-img{border-color:var(--el-color-primary)}
.thumb-index{position:absolute;top:0;left:2px;font-size:10px;line-height:1;padding:1px 4px;border-radius:4px;
  background:var(--el-fill-color-darker);color:var(--el-text-color-secondary)}
.thumb.main::after{content:'主图';position:absolute;top:0;right:0;font-size:10px;line-height:1;padding:2px 4px;border-radius:4px;
  background:var(--el-color-primary);color:#fff}
.thumb-empty{font-size:12px;color:var(--el-text-color-placeholder)}
.pane-foot{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.help{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;
  border:1px solid var(--el-border-color);color:var(--el-text-color-secondary);font-size:11px;cursor:help;line-height:1}
.img-fail{display:flex;flex-direction:column;gap:4px;align-items:center;justify-content:center;width:100%;height:100%;
  font-size:12px;color:var(--el-text-color-secondary);cursor:pointer}
.img-fail b{font-weight:500;color:var(--el-color-primary)}
.thumb-fail{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:1/1;font-size:11px;
  border-radius:6px;color:var(--el-color-primary);background:var(--el-fill-color);cursor:pointer}
</style>
