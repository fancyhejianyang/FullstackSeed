<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { UploadRequestOptions } from 'element-plus';
import { startMiaoshouImageProcessing, uploadListingImage, uploadMiaoshouImageLink, waitForAiMaterialImage } from '@/api/sourcing';

const props = defineProps<{
  modelValue: boolean;
  imageUrl: string;
  aiConfigId?: number;
  defaultPrompt?: string;
  /** SKU 分组里的图挂在 SKU 行上，删掉会让规格没图，那边不给删 */
  canDelete?: boolean;
}>();
const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'replaced', value: string): void;
  (event: 'deleted', value: string): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const mode = ref<'select' | 'upload' | 'ai'>('select');
const prompt = ref(props.defaultPrompt || '保留商品外观、颜色、材质和结构，只优化背景与光线，让商品更干净突出，不添加配件、文字、水印或不存在的功能。');
const busy = ref(false);
const stage = ref('选择要修改的区域，或直接上传替换、交给 AI 重做');

const stageRef = ref<HTMLElement | null>(null);
const imgRef = ref<HTMLImageElement | null>(null);
const dragging = ref(false);
const start = ref({ x: 0, y: 0 });
const selection = ref<{ x: number; y: number; w: number; h: number } | null>(null);

const hasSelection = computed(() => Boolean(selection.value && selection.value.w > 8 && selection.value.h > 8));

watch(() => props.modelValue, (open) => {
  if (open) {
    selection.value = null;
    mode.value = 'select';
    stage.value = '选择要修改的区域，或直接上传替换、交给 AI 重做';
    if (props.defaultPrompt) prompt.value = props.defaultPrompt;
  }
});

function pointOf(event: MouseEvent) {
  const box = stageRef.value?.getBoundingClientRect();
  if (!box) return { x: 0, y: 0 };
  return {
    x: Math.min(Math.max(event.clientX - box.left, 0), box.width),
    y: Math.min(Math.max(event.clientY - box.top, 0), box.height),
  };
}

function onDown(event: MouseEvent) {
  if (mode.value !== 'select') return;
  dragging.value = true;
  start.value = pointOf(event);
  selection.value = { x: start.value.x, y: start.value.y, w: 0, h: 0 };
}

function onMove(event: MouseEvent) {
  if (!dragging.value) return;
  const current = pointOf(event);
  selection.value = {
    x: Math.min(start.value.x, current.x),
    y: Math.min(start.value.y, current.y),
    w: Math.abs(current.x - start.value.x),
    h: Math.abs(current.y - start.value.y),
  };
}

function onUp() {
  dragging.value = false;
  if (selection.value && (selection.value.w < 8 || selection.value.h < 8)) selection.value = null;
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片加载失败'));
    image.src = url;
  });
}

/** 框选区域裁成新图：按显示尺寸与原始像素的比例换算。 */
async function cropSelection(): Promise<File> {
  const rect = selection.value;
  const element = imgRef.value;
  if (!rect || !element) throw new Error('请先在图片上框选区域');
  const image = await loadImage(props.imageUrl);
  const scale = image.naturalWidth / element.clientWidth;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rect.w * scale));
  canvas.height = Math.max(1, Math.round(rect.h * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器不支持裁剪');
  context.drawImage(image, rect.x * scale, rect.y * scale, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('裁剪失败，请重试');
  return new File([blob], `crop-${Date.now()}.png`, { type: 'image/png' });
}

async function replaceWith(file: File) {
  const uploaded = await uploadListingImage(file);
  if (!uploaded?.url) throw new Error('上传失败');
  emit('replaced', uploaded.url);
  stage.value = '已替换为新的图片';
  ElMessage.success('图片已替换');
}

async function uploadRequest(options: UploadRequestOptions) {
  busy.value = true;
  try { await replaceWith(options.file as File); }
  catch (error) { ElMessage.error(errorText(error, '上传替换失败')); }
  finally { busy.value = false; }
}

async function confirmSelection() {
  busy.value = true;
  try { await replaceWith(await cropSelection()); selection.value = null; }
  catch (error) { ElMessage.error(errorText(error, '裁剪替换失败')); }
  finally { busy.value = false; }
}

async function runAi() {
  if (!props.aiConfigId) { ElMessage.warning('先在顶部填写图片生成 AI 配置 ID'); return; }
  if (!prompt.value.trim()) { ElMessage.warning('请填写修改要求'); return; }
  if (!/^https:\/\//i.test(props.imageUrl)) { ElMessage.warning('AI 重做只支持公网 HTTPS 图片'); return; }
  busy.value = true;
  stage.value = 'AI 正在生成，通常需要 1-2 分钟…';
  try {
    const task = await startMiaoshouImageProcessing({ imageUrl: props.imageUrl, aiConfigId: props.aiConfigId, prompt: prompt.value.trim() });
    const generated = await waitForAiMaterialImage(task.materialId);
    const uploaded = await uploadMiaoshouImageLink(generated);
    const payload = (uploaded as any)?.data?.data ?? (uploaded as any)?.data ?? uploaded;
    emit('replaced', String(payload?.picturePath ?? payload?.imgUrl ?? payload?.url ?? generated));
    stage.value = '已用 AI 生成结果替换当前图片';
    ElMessage.success('AI 图片已替换');
  } catch (error) {
    stage.value = 'AI 生成失败，可换上传替换';
    ElMessage.error(errorText(error, 'AI 图片生成失败'));
  } finally { busy.value = false; }
}

function errorText(error: unknown, fallback: string) {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  return error instanceof Error ? error.message : fallback;
}

/** 删除当前这张图：只从本商品的图片列表里移除，磁盘上的文件不动（重写记录/预览还要用） */
async function removeImage() {
  if (props.canDelete === false) return;
  try {
    await ElMessageBox.confirm(
      '删除后这张图会从当前商品的图片列表里移除，写入妙手时不再使用。磁盘上的原文件不会被删除，需要时可以重新上传。',
      '删除这张图',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger' },
    );
  } catch {
    return;
  }
  emit('deleted', props.imageUrl);
}
</script>

<template>
  <el-dialog v-model="visible" title="编辑图片" width="980px" append-to-body>
    <div class="editor">
      <div class="editor-left">
        <div class="toolbar">
          <el-button-group>
            <el-button size="small" :type="mode === 'select' ? 'primary' : 'default'" @click="mode = 'select'">框选</el-button>
            <el-button size="small" :disabled="!hasSelection" @click="confirmSelection" :loading="busy">裁成新图</el-button>
            <el-button size="small" :disabled="!selection" @click="selection = null">清除选区</el-button>
          </el-button-group>
          <el-upload :show-file-list="false" :http-request="uploadRequest" accept="image/png,image/jpeg,image/webp">
            <el-button size="small" :loading="busy">上传替换</el-button>
          </el-upload>
        </div>
        <div
          ref="stageRef"
          class="stage"
          :class="{ selecting: mode === 'select' }"
          @mousedown="onDown"
          @mousemove="onMove"
          @mouseup="onUp"
          @mouseleave="onUp"
        >
          <img ref="imgRef" :src="imageUrl" alt="当前商品图" draggable="false" />
          <div
            v-if="selection"
            class="selection"
            :style="{ left: `${selection.x}px`, top: `${selection.y}px`, width: `${selection.w}px`, height: `${selection.h}px` }"
          />
        </div>
        <p class="hint">{{ stage }}</p>
      </div>
      <div class="editor-right">
        <div class="side-title">修改要求</div>
        <el-input v-model="prompt" type="textarea" :rows="5" placeholder="例如：把选中区域的纹理做得更精细，保持整体光线和画面风格一致" />
        <div class="ref">
          <el-image :src="imageUrl" fit="cover" />
          <div>
            <div class="side-title">当前图片作为参考图</div>
            <div class="hint">AI 会保留商品本体，只按你的要求重做</div>
          </div>
        </div>
        <el-button type="primary" class="wide" :loading="busy" @click="runAi">生成并替换当前图片</el-button>
        <p class="hint">生成完成后直接替换当前图片，原图会自动保留在采集图里。</p>
      </div>
    </div>
    <template #footer>
      <div class="dialog-foot">
        <el-tooltip placement="top" :disabled="canDelete !== false" content="SKU 图挂在规格行上，要删请到 SKU 页签删掉该规格">
          <span>
            <el-button type="danger" plain :disabled="canDelete === false" @click="removeImage">删除这张图</el-button>
          </span>
        </el-tooltip>
        <el-button @click="visible = false">关闭</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.editor{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:16px}
.editor-left{min-width:0;display:flex;flex-direction:column;gap:10px}
.toolbar{display:flex;gap:10px;align-items:center}
.stage{position:relative;border:1px solid var(--el-border-color-lighter);border-radius:10px;overflow:hidden;background:var(--el-fill-color-light);display:flex;justify-content:center}
.stage.selecting{cursor:crosshair}
.stage img{max-width:100%;max-height:440px;display:block;user-select:none}
.selection{position:absolute;border:2px dashed var(--el-color-primary);background:rgba(64,158,255,.16);pointer-events:none}
.editor-right{display:flex;flex-direction:column;gap:12px}
.side-title{font-size:13px;font-weight:600;margin-bottom:6px}
.ref{display:flex;gap:10px;align-items:center;padding:8px;border:1px solid var(--el-border-color-lighter);border-radius:8px}
.ref .el-image{width:52px;height:52px;border-radius:6px;flex:none}
.ref .side-title{margin:0 0 2px}
.wide{width:100%}
.hint{font-size:12px;color:var(--el-text-color-secondary);margin:0}
.dialog-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}
</style>
