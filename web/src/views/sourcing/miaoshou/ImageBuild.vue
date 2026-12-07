<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import type { UploadRequestOptions } from 'element-plus';
import {
  createMiaoshouFullItem,
  searchMiaoshouCategories,
  transformMiaoshouProduct,
  uploadListingImage,
} from '@/api/sourcing';
import { appendRecord } from './ledgerStore';
import { computePrice } from './pricing';
import { missingLabel } from './labels';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import type { SkuRow, TemuTemplate, WriteRecord } from './types';
import type { WorkbenchSettings } from './templateStore';
import PreviewDialog from './PreviewDialog.vue';

const props = defineProps<{
  shopId?: number;
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>;
  aiConfigId?: number;
  template: TemuTemplate | null;
  settings: WorkbenchSettings;
}>();
const emit = defineEmits<{ (event: 'wrote', record: WriteRecord): void; (event: 'records'): void }>();

/** 一个图片项目 = 一个待建商品，最多 8 张图，最多 100 个项目。 */
interface ImageProject {
  id: string;
  urls: string[];
  fileName: string;
  status: 'idle' | 'uploading' | 'ready' | 'running' | 'done' | 'failed';
  progress: number;
  message?: string;
  result?: Record<string, any>;
  written?: boolean;
}

const MAX_PROJECTS = 100;
const MAX_IMAGES = 8;

const projects = ref<ImageProject[]>([]);
const uploading = ref(false);
const running = ref(false);
const cancelled = ref(false);

const generateMode = ref<'perProject' | 'sameAll'>('perProject');
const categoryMode = ref<'ai' | 'manual'>('ai');
const manualCategory = ref('');
const titleMode = ref<'ai' | 'template'>('ai');
const imageMode = ref<'ai' | 'template'>('ai');
const setCount = ref(1);
const imagesPerSet = ref(6);
const priceExtra = ref(0);
const note = ref('');
const skuSource = ref<'ai' | 'manual'>('ai');

const searchKeyword = ref('');
const searching = ref(false);
const categoryHits = ref<Array<{ cid: string; name: string; path: string }>>([]);

const previewVisible = ref(false);
const previewProject = ref<ImageProject | null>(null);

const readyCount = computed(() => projects.value.filter((item) => item.status === 'done' && !item.written).length);
const shortfall = computed(() => projects.value.filter((item) => item.urls.length < imagesPerSet.value).length);

function apiErrorText(error: unknown): string {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  return error instanceof Error ? error.message : '';
}

function addProject(urls: string[], fileName: string) {
  projects.value = [
    ...projects.value,
    { id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, urls, fileName, status: 'ready', progress: 0 },
  ];
}

/** 一次选多张图：单选一个文件就是一组，多选按文件名归组（同前缀视为同一商品）。 */
async function uploadFiles(files: File[]) {
  const accepted = files.filter((file) => /^image\/(png|jpeg|webp)$/.test(file.type));
  if (accepted.length !== files.length) ElMessage.warning('只接受 JPG / PNG / WEBP，其余文件已跳过');
  if (!accepted.length) return;
  if (projects.value.length + accepted.length > MAX_PROJECTS) {
    ElMessage.warning(`一次最多 ${MAX_PROJECTS} 个图片项目，已截断`);
  }
  const room = Math.max(0, MAX_PROJECTS - projects.value.length);
  uploading.value = true;
  try {
    for (const file of accepted.slice(0, room)) {
      const placeholder: ImageProject = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        urls: [],
        fileName: file.name,
        status: 'uploading',
        progress: 30,
      };
      projects.value = [...projects.value, placeholder];
      try {
        const uploaded = await uploadListingImage(file);
        if (!uploaded?.url) throw new Error('上传返回缺少图片地址');
        projects.value = projects.value.map((item) => (item.id === placeholder.id
          ? { ...item, urls: [uploaded.url], status: 'ready', progress: 100 }
          : item));
      } catch (error) {
        projects.value = projects.value.map((item) => (item.id === placeholder.id
          ? { ...item, status: 'failed', progress: 100, message: apiErrorText(error) || '上传失败' }
          : item));
      }
    }
  } finally { uploading.value = false; }
}

function uploadRequest(options: UploadRequestOptions) {
  return uploadFiles([options.file as File]);
}

function onDrop(event: DragEvent) {
  event.preventDefault();
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length) void uploadFiles(files);
}

/** Ctrl+V 直接粘贴图片：从剪贴板提取图片文件走统一上传。 */
function onPaste(event: ClipboardEvent) {
  const items = Array.from(event.clipboardData?.items ?? []);
  const files = items
    .filter((item) => item.kind === 'file' && /^image\/(png|jpeg|webp)$/.test(item.type))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
  if (!files.length) return;
  event.preventDefault();
  void uploadFiles(files);
}

onMounted(() => document.addEventListener('paste', onPaste));
onBeforeUnmount(() => document.removeEventListener('paste', onPaste));

function removeProject(id: string) {
  projects.value = projects.value.filter((item) => item.id !== id);
}

function addMoreImages(project: ImageProject, files: File[]) {
  void (async () => {
    for (const file of files) {
      if (project.urls.length >= MAX_IMAGES) { ElMessage.warning(`单个商品最多 ${MAX_IMAGES} 张图`); return; }
      try {
        const uploaded = await uploadListingImage(file);
        if (!uploaded?.url) throw new Error('上传返回缺少图片地址');
        projects.value = projects.value.map((item) => (item.id === project.id ? { ...item, urls: [...item.urls, uploaded.url] } : item));
      } catch (error) { ElMessage.error({ message: apiErrorText(error) || '上传失败', grouping: true }); }
    }
  })();
}

function extraUpload(project: ImageProject, options: UploadRequestOptions) {
  addMoreImages(project, [options.file as File]);
}

async function searchCategory() {
  const term = searchKeyword.value.trim();
  if (!term) return;
  searching.value = true;
  try {
    const data = await searchMiaoshouCategories({ keyword: term, limit: 8 });
    categoryHits.value = data?.list ?? [];
    if (!categoryHits.value.length) ElMessage.warning('没有匹配的末级类目，换个关键词或直接填类目 ID');
  } catch (error) {
    ElMessage.error({ message: apiErrorText(error) || '类目检索失败', grouping: true });
  } finally { searching.value = false; }
}

function applyTemplatePrice(info: Record<string, any>) {
  if (!props.template || !info?.skuMap) return;
  const map = info.skuMap as Record<string, SkuRow>;
  const fallback = Number(info.price) || 0;
  for (const sku of Object.values(map)) {
    const collect = Number(sku?.price ?? fallback) || 0;
    if (collect <= 0) continue;
    sku.price = (computePrice(collect, props.template.pricing) + (Number(priceExtra.value) || 0)).toFixed(2);
  }
}

function buildSourceData(project: ImageProject) {
  const base = props.template?.categoryId
    ? { title: project.fileName.replace(/\.[a-z]+$/i, ''), categoryHint: props.template.categoryPath }
    : { title: project.fileName.replace(/\.[a-z]+$/i, '') };
  return {
    ...base,
    imageOnly: true,
    productNote: note.value || undefined,
    skuSource: skuSource.value,
    imagesPerSet: imagesPerSet.value,
  };
}

async function runGenerate() {
  const targets = projects.value.filter((item) => item.status === 'ready' || item.status === 'failed');
  if (!targets.length) { ElMessage.warning('没有待生成的图片项目'); return; }
  if (!props.aiConfigId) { ElMessage.warning('请先在系统设置里填写内容创作 AI 配置'); return; }
  if (!props.shopId) { ElMessage.warning('请先在系统设置里选择写入店铺'); return; }
  if (categoryMode.value === 'manual' && !manualCategory.value.trim()) {
    ElMessage.warning('手选类目模式下请先绑定类目');
    return;
  }
  running.value = true;
  cancelled.value = false;
  let done = 0;
  const failures: string[] = [];
  try {
    for (const project of targets) {
      if (cancelled.value) break;
      const patch = (next: Partial<ImageProject>) => {
        projects.value = projects.value.map((item) => (item.id === project.id ? { ...item, ...next } : item));
      };
      patch({ status: 'running', progress: 20, message: undefined });
      try {
        const request = {
          aiConfigId: props.aiConfigId,
          shopId: props.shopId,
          sourceData: buildSourceData(project),
          categoryId: (categoryMode.value === 'manual' ? manualCategory.value.trim() : props.template?.categoryId) || undefined,
          titleRule: titleMode.value === 'template' ? props.template?.titleRule || undefined : undefined,
          titleLength: props.settings.titleLength,
          imagePrompt: imageMode.value === 'template' ? props.template?.imagePrompt || undefined : undefined,
          originCountry: props.template?.originCountry || undefined,
          originProvince: props.template?.originProvince || undefined,
          selectedPids: props.template?.selectedPids?.length ? props.template.selectedPids : undefined,
          attributeDefaults: props.template?.attributeDefaults?.length ? props.template.attributeDefaults : undefined,
          defaultPackage: props.template?.defaultPackage,
        };
        let response: any;
        try {
          response = await transformMiaoshouProduct({ ...request, imageUrls: project.urls.slice(0, MAX_IMAGES) });
        } catch (error) {
          // 以图建品本来就是靠图，模型不支持识图时降级没有意义，直接报清楚
          throw new Error(/识别图片|识图|视觉|vision/i.test(apiErrorText(error))
            ? '当前内容 AI 模型不支持识图，以图建品需要配一个支持图片识别的模型'
            : apiErrorText(error) || '生成失败');
        }
        if (cancelled.value) break;
        const body: any = (response as any)?.data ?? response;
        const info = (body?.siteCollectItemInfo ?? body) as Record<string, any>;
        const site = props.shops.find((shop) => Number(shop.shopId) === Number(props.shopId))?.site;
        info.collectBoxDetailShopList = [{ shopId: props.shopId, ...(site ? { site } : {}) }];
        info.imgUrls = project.urls.length ? project.urls : info.imgUrls;
        applyTemplatePrice(info);
        // 缺项与"AI 推断"分开提示：推断项不拦写入，但要让运营知道哪些值不是采集来的
        const missingCount = Array.isArray(info.missingFields) ? info.missingFields.length : 0;
        const estimatedCount = Array.isArray(info.estimatedFields) ? info.estimatedFields.length : 0;
        const note = missingCount
          ? `${missingCount} 项待补`
          : estimatedCount ? `${estimatedCount} 项为 AI 推断` : undefined;
        patch({ status: 'done', progress: 100, result: info, message: note });
        done += 1;
      } catch (error) {
        const message = apiErrorText(error) || '生成失败';
        failures.push(`${project.fileName.slice(0, 14)}：${message}`);
        patch({ status: 'failed', progress: 100, message });
      }
    }
    if (done) ElMessage.success(`${done} 个商品已生成，核对后写入妙手`);
    if (failures.length) ElMessage.warning({ message: failures.slice(0, 2).join('；'), duration: 8000 });
  } finally { running.value = false; }
}

async function writeProject(project: ImageProject) {
  const info = project.result;
  if (!info) { ElMessage.warning('这条还没有生成结果'); return; }
  try {
    const writeKey = idempotencyKeyFor('miaoshou-create', `image-${project.id}`);
    const response = await createMiaoshouFullItem({ siteCollectItemInfo: info }, { idempotencyKey: writeKey });
    releaseIdempotencyKey('miaoshou-create', `image-${project.id}`);
    const detailId = Number((response as any)?.detailId ?? (response as any)?.data?.detailId ?? 0) || null;
    const record: WriteRecord = {
      id: `wr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemKey: project.id,
      title: String(info.title ?? '以图建品'),
      cover: String(info.imgUrls?.[0] ?? ''),
      at: Date.now(),
      status: 'success',
      target: '妙手 Temu 全托 · 以图建品',
      cid: String(info.cid ?? ''),
      generatedImages: 0,
      collectedImages: project.urls.length,
      shopId: props.shopId,
      publishStatus: 'none',
      detailId,
      payload: JSON.parse(JSON.stringify(info)),
    };
    appendRecord(record);
    projects.value = projects.value.map((item) => (item.id === project.id ? { ...item, written: true } : item));
    emit('wrote', record);
    ElMessage.success('已写入妙手全托采集箱（未发布）');
  } catch (error) {
    ElMessage.error({ message: apiErrorText(error) || '写入失败', grouping: true });
  }
}

function openPreview(project: ImageProject) {
  previewProject.value = project;
  previewVisible.value = true;
}

const jsonVisible = ref(false);
const jsonText = ref('');
function openJson() {
  jsonText.value = JSON.stringify(previewProject.value?.result ?? {}, null, 2);
  jsonVisible.value = true;
}

const previewInfo = computed(() => previewProject.value?.result ?? null);
</script>

<template>
  <div class="ib">
    <div class="ib-main">
      <section class="dropzone" @dragover.prevent @drop="onDrop">
        <el-upload drag multiple :show-file-list="false" :http-request="uploadRequest" accept="image/png,image/jpeg,image/webp" class="uploader">
          <div class="drop-inner">
            <div class="drop-icon">⇪</div>
            <div class="drop-title">拖拽文件到此处，或<span class="link">点击选择商品图片</span>，支持 Ctrl+V 粘贴图片</div>
            <div class="drop-sub">一次最多 {{ MAX_PROJECTS }} 个图片项目 · 单个商品最多 {{ MAX_IMAGES }} 张 · 支持 JPG / PNG / WEBP · 截图后可直接粘贴</div>
            <el-button type="primary" size="small" :loading="uploading">上传图片</el-button>
          </div>
        </el-upload>
      </section>

      <section class="card">
        <div class="card-head">
          <h4>图片项目</h4>
          <span class="hint">{{ projects.length }} 个 · 待生成 {{ projects.filter((item) => item.status === 'ready').length }} 个</span>
        </div>
        <div v-if="projects.length" class="project-grid">
          <div v-for="project in projects" :key="project.id" class="project">
            <div class="thumbs">
              <el-image v-for="url in project.urls.slice(0, 4)" :key="url" :src="url" fit="cover" />
              <div v-if="!project.urls.length" class="thumb-empty">{{ project.status === 'uploading' ? '上传中' : '无图' }}</div>
              <span v-if="project.urls.length > 4" class="more">+{{ project.urls.length - 4 }}</span>
            </div>
            <div class="project-body">
              <div class="project-title" :title="project.fileName">{{ project.fileName }}</div>
              <div class="project-meta">
                <span>{{ project.urls.length }} 张</span>
                <span v-if="project.status === 'done'" class="ok">已生成</span>
                <span v-else-if="project.status === 'failed'" class="bad">失败</span>
                <span v-else-if="project.status === 'running'" class="run">生成中 {{ project.progress }}%</span>
                <span v-else-if="project.written" class="ok">已写入</span>
              </div>
              <div v-if="project.message" class="project-msg">{{ project.message }}</div>
            </div>
            <div class="project-actions">
              <el-upload :show-file-list="false" :http-request="(options: any) => extraUpload(project, options)" accept="image/png,image/jpeg,image/webp">
                <el-button text size="small">加图</el-button>
              </el-upload>
              <el-button text size="small" :disabled="project.status !== 'done'" @click="openPreview(project)">预览</el-button>
              <el-button text size="small" type="primary" :disabled="project.status !== 'done' || project.written" @click="writeProject(project)">写入</el-button>
              <el-button text size="small" type="danger" @click="removeProject(project.id)">删除</el-button>
            </div>
          </div>
        </div>
        <el-empty v-else description="先上传商品图片，一次可以建 100 个商品" :image-size="70" />
      </section>
    </div>

    <aside class="ib-side">
      <section class="card">
        <div class="card-head"><h4>生成设置</h4><span class="hint">对之后生成的项目生效</span></div>

        <div class="row">
          <label>生成方式</label>
          <el-select v-model="generateMode" size="small">
            <el-option label="按图片分别生成（推荐）" value="perProject" />
            <el-option label="全部按同一套生成" value="sameAll" />
          </el-select>
        </div>

        <div class="row">
          <label>类目</label>
          <el-radio-group v-model="categoryMode" size="small">
            <el-radio value="ai">AI 识别类目</el-radio>
            <el-radio value="manual">手动指定</el-radio>
          </el-radio-group>
        </div>
        <div v-if="categoryMode === 'manual'" class="row sub-row">
          <label />
          <div class="inline">
            <el-input v-model="searchKeyword" size="small" placeholder="搜索类目或填 cid" @keyup.enter="searchCategory" />
            <el-button size="small" :loading="searching" @click="searchCategory">查</el-button>
          </div>
        </div>
        <div v-if="categoryMode === 'manual' && categoryHits.length" class="hits">
          <div v-for="hit in categoryHits" :key="hit.cid" class="hit" @click="manualCategory = hit.cid; categoryHits = []">
            <span>{{ hit.name }}</span><span class="cid">{{ hit.cid }}</span>
          </div>
        </div>
        <div v-if="categoryMode === 'manual'" class="row sub-row">
          <label />
          <el-input v-model="manualCategory" size="small" placeholder="类目 ID，如 12140" />
        </div>

        <div class="row">
          <label>标题提示词</label>
          <el-select v-model="titleMode" size="small">
            <el-option label="AI 自选（按图片识别）" value="ai" />
            <el-option label="用模板的标题要求" value="template" />
          </el-select>
        </div>
        <div class="row">
          <label>生图提示词</label>
          <el-select v-model="imageMode" size="small">
            <el-option label="AI 自选（按图片识别）" value="ai" />
            <el-option label="用模板的生图要求" value="template" />
          </el-select>
        </div>

        <div class="row">
          <label>生成套数</label>
          <el-select v-model="setCount" size="small">
            <el-option v-for="count in [1, 2, 3, 5]" :key="count" :label="`${count} 套`" :value="count" />
          </el-select>
        </div>
        <div class="row">
          <label>每套图片</label>
          <el-select v-model="imagesPerSet" size="small">
            <el-option v-for="count in [3, 4, 5, 6, 7, 8]" :key="count" :label="`${count} 张`" :value="count" />
          </el-select>
        </div>
        <div class="row">
          <label>加价</label>
          <el-input-number v-model="priceExtra" :min="0" :precision="2" size="small" controls-position="right" />
        </div>
        <p v-if="shortfall" class="hint warn">有 {{ shortfall }} 个商品图片少于 {{ imagesPerSet }} 张，生成时按实际张数处理。</p>

        <div class="row">
          <label>SKU 来源</label>
          <el-select v-model="skuSource" size="small">
            <el-option label="AI 识别 SKU（颜色/规格从图判断）" value="ai" />
            <el-option label="手动填写（生成后在编辑页补）" value="manual" />
          </el-select>
        </div>

        <div class="block-note">
          <label>商品补充说明（选填）</label>
          <el-input
            v-model="note"
            type="textarea"
            :rows="3"
            maxlength="200"
            show-word-limit
            placeholder="例如：材质是 304 不锈钢，两个一组装，不要写成塑料"
          />
        </div>

        <div class="actions">
          <el-button size="small" :disabled="!running" @click="cancelled = true">停止</el-button>
          <el-button type="primary" size="small" :loading="running" :disabled="!projects.length" @click="runGenerate">
            开始 AI 处理 {{ projects.filter((item) => item.status === 'ready').length || '' }}
          </el-button>
        </div>
        <p class="hint">生成的商品只进采集箱，不自动发布；写入后可去「写入记录」重试或到妙手后台发布。</p>
      </section>
    </aside>

    <PreviewDialog
      v-model="previewVisible"
      :info="previewInfo"
      :collected-images="previewProject?.urls ?? []"
      :generated-images="[]"
      :sku-images="[]"
      :source-title="previewProject?.fileName ?? ''"
      :confirm-disabled="previewProject?.status !== 'done' || Boolean(previewProject?.written)"
      :confirm-text="previewProject?.written ? '已写入妙手采集箱' : '确认无误并写入妙手未发布'"
      @confirm="previewProject && writeProject(previewProject)"
      @detail="openJson"
    />

    <el-dialog v-model="jsonVisible" title="完整商品数据" width="880px" append-to-body>
      <pre class="json">{{ jsonText }}</pre>
    </el-dialog>
  </div>
</template>

<style scoped>
.ib{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:16px;min-height:0;height:100%;overflow:auto}
.ib-main{display:flex;flex-direction:column;gap:14px;min-width:0}
.dropzone{background:var(--el-bg-color);border:1px dashed var(--el-border-color);border-radius:12px;padding:6px}
.uploader{width:100%}
.uploader :deep(.el-upload){width:100%}
.uploader :deep(.el-upload-dragger){width:100%;border:none;background:transparent;padding:26px 16px}
.uploader :deep(.el-upload-dragger:hover){background:var(--el-fill-color-lighter)}
.drop-inner{display:flex;flex-direction:column;align-items:center;gap:8px}
.drop-icon{font-size:26px;color:var(--el-text-color-placeholder);line-height:1}
.drop-title{font-size:13px}
.drop-title .link{color:var(--el-color-primary);margin-left:2px}
.drop-sub{font-size:11px;color:var(--el-text-color-placeholder)}
.card{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:14px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.card-head h4{margin:0;font-size:13px}
.project-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.project{border:1px solid var(--el-border-color-lighter);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px}
.thumbs{position:relative;display:flex;gap:4px;flex-wrap:wrap}
.thumbs .el-image{width:48px;height:48px;border-radius:5px;background:var(--el-fill-color-light)}
.thumb-empty{width:48px;height:48px;border-radius:5px;background:var(--el-fill-color-light);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--el-text-color-placeholder)}
.more{position:absolute;right:0;bottom:0;font-size:10px;background:rgba(0,0,0,.55);color:#fff;border-radius:4px;padding:0 4px}
.project-title{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.project-meta{display:flex;gap:8px;font-size:11px;color:var(--el-text-color-placeholder)}
.project-meta .ok{color:var(--el-color-success)}
.project-meta .bad{color:var(--el-color-danger)}
.project-meta .run{color:var(--el-color-primary)}
.project-msg{font-size:11px;color:var(--el-color-warning);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.project-actions{display:flex;flex-wrap:wrap;gap:0}
.project-actions :deep(.el-button){padding:0 4px;height:22px}
.ib-side{min-width:0}
.row{display:grid;grid-template-columns:78px minmax(0,1fr);gap:8px;align-items:center;margin-bottom:8px}
.row label{font-size:12px;color:var(--el-text-color-secondary)}
.row .el-select,.row .el-input-number{width:100%}
.row :deep(.el-radio){margin-right:8px;font-size:12px}
.sub-row{margin-top:-4px}
.inline{display:flex;gap:6px}
.hits{border:1px solid var(--el-border-color-lighter);border-radius:6px;margin-bottom:8px;max-height:150px;overflow:auto}
.hit{display:flex;justify-content:space-between;gap:8px;padding:5px 8px;font-size:12px;cursor:pointer}
.hit:hover{background:var(--el-fill-color-light)}
.cid{font-family:ui-monospace,monospace;font-size:11px;color:var(--el-text-color-secondary)}
.block-note{display:flex;flex-direction:column;gap:6px;margin:10px 0}
.block-note label{font-size:12px;color:var(--el-text-color-secondary)}
.actions{display:flex;gap:8px;justify-content:flex-end}
.hint{font-size:11px;color:var(--el-text-color-placeholder);margin:8px 0 0;line-height:1.6}
.hint.warn{color:var(--el-color-warning)}
.json{max-height:520px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:12px;border-radius:8px;margin:0}
@media(max-width:1200px){.ib{grid-template-columns:1fr}}
</style>
