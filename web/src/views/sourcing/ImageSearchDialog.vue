<script lang="ts">
/** 图搜入参：图片地址与本地图片二选一，父页面负责换 imageId 和发起搜索 */
export type ImageSearchPayload =
  | { type: 'url'; imageAddress: string }
  | { type: 'file'; imageBase64: string };
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, type UploadFile } from 'element-plus';
import Dialog from '@/components/Dialog.vue';
import Input from '@/components/Input.vue';

const emit = defineEmits<{ submit: [payload: ImageSearchPayload] }>();

const visible = defineModel<boolean>('visible', { required: true });

const mode = ref<'url' | 'file'>('url');
const imageAddress = ref('');
const imageBase64 = ref('');
const previewUrl = ref('');
const reading = ref(false);

const canSubmit = computed(() =>
  mode.value === 'url' ? imageAddress.value.trim() !== '' : imageBase64.value !== '',
);

watch(visible, (value) => {
  if (value) return;
  imageAddress.value = '';
  resetFile();
});

function resetFile() {
  imageBase64.value = '';
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
}

async function handleFileChange(file: UploadFile) {
  const raw = file.raw;
  if (!raw) return;
  if (raw.size > 5 * 1024 * 1024) {
    ElMessage.error('图片不能超过 5MB');
    return;
  }
  resetFile();
  reading.value = true;
  try {
    imageBase64.value = await readAsDataUrl(raw);
    previewUrl.value = imageBase64.value;
  } catch {
    ElMessage.error('图片读取失败，请重新选择');
  } finally {
    reading.value = false;
  }
}

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function submit() {
  if (mode.value === 'url') {
    const value = imageAddress.value.trim();
    if (!value) {
      ElMessage.warning('请输入图片地址');
      return;
    }
    emit('submit', { type: 'url', imageAddress: value });
    return;
  }
  if (!imageBase64.value) {
    ElMessage.warning('请选择图片');
    return;
  }
  emit('submit', { type: 'file', imageBase64: imageBase64.value });
}
</script>

<template>
  <Dialog v-model="visible" title="图片搜索" width="520px" @confirm="submit">
    <el-tabs v-model="mode">
      <el-tab-pane label="图片地址" name="url">
        <Input v-model="imageAddress" placeholder="粘贴图片地址" clearable />
      </el-tab-pane>
      <el-tab-pane label="本地图片" name="file">
        <el-upload
          class="image-search__upload"
          drag
          :auto-upload="false"
          :show-file-list="false"
          accept="image/*"
          :on-change="handleFileChange"
        >
          <div v-if="previewUrl" class="image-search__preview">
            <img :src="previewUrl" alt="待搜索图片" />
          </div>
          <template v-else>
            <el-icon class="image-search__icon"><UploadFilled /></el-icon>
            <div class="el-upload__text">拖拽图片到此处，或点击选择</div>
          </template>
        </el-upload>
      </el-tab-pane>
    </el-tabs>
  </Dialog>
</template>

<style scoped>
.image-search__upload {
  width: 100%;
}
.image-search__icon {
  font-size: 32px;
  color: var(--color-text-secondary);
}
.image-search__preview img {
  max-height: 220px;
  max-width: 100%;
  object-fit: contain;
}
</style>
