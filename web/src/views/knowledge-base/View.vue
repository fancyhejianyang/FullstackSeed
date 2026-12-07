<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import Button from '@/components/Button.vue';
import Input from '@/components/Input.vue';
import { formatDateTime } from '@/utils/format';
import {
  getKnowledgeBase,
  getKnowledgeBaseChunks,
  getKnowledgeBaseIndexes,
  getKnowledgeBaseDocuments,
  type KnowledgeBase,
  type KnowledgeBaseChunk,
  type KnowledgeBaseIndex,
} from '@/api/knowledgeBase';
import ManualChunkEditor from './ManualChunkEditor.vue';

const props = defineProps<{
  row?: KnowledgeBase | null;
  categoryName?: string;
}>();

const visible = defineModel<boolean>('visible', { required: true });
const loading = ref(false);
const detail = ref<KnowledgeBase | null>(null);
const rowData = computed(() => detail.value ?? props.row);
const activeTab = ref('basic');
const chunkKeyword = ref('');
const chunkLoading = ref(false);
const chunks = ref<KnowledgeBaseChunk[]>([]);
const chunkTotal = ref(0);
const chunkPage = ref(1);
const chunkPageSize = ref(10);
const indexKeyword = ref('');
const indexLoading = ref(false);
const indexes = ref<KnowledgeBaseIndex[]>([]);
const indexTotal = ref(0);
const indexPage = ref(1);
const indexPageSize = ref(10);
const activeDocumentId = ref<number | null>(null);
const manualEditorVisible = ref(false);
const manualLoading = ref(false);
const parsedContent = computed(() =>
  normalizeParsedContentForDisplay(rowData.value?.contentText || ''),
);

/** 内容 Tab 只做展示层换行兼容，不改动数据库中的原始正文。 */
function normalizeParsedContentForDisplay(content: string) {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .trim();
}
// 仅允许 http(s) 协议的文件地址，避免注入 javascript: 等危险链接
const safeFileUrl = computed(() => {
  const url = rowData.value?.fileUrl || '';
  return /^https?:\/\//i.test(url) ? url : '';
});
function getContentTypeLabel(value?: KnowledgeBase['contentType']) {
  const map: Record<string, string> = {
    text: '文本',
    pdf: 'PDF',
    word: 'Word',
    image: '图片',
    file: '文件',
    mixed: '混合',
  };
  return value ? (map[value] ?? value) : '-';
}

function getStatusLabel(status?: string) {
  const map: Record<string, string> = {
    pending: '待处理',
    processing: '处理中',
    success: '成功',
    failed: '失败',
  };
  return status ? (map[status] ?? status) : '-';
}

function getVectorStatusLabel(value?: string | null) {
  const map: Record<string, string> = {
    pending: '待向量化',
    processing: '向量化中',
    success: '已写入',
    failed: '失败',
    skipped: '未变化',
  };
  return map[value || 'pending'] || value || '-';
}

function getChunkBlockTypeLabel(value?: string | null) {
  const map: Record<string, string> = {
    paragraph: '段落',
    list: '列表',
    table: '表格',
    mixed: '混合',
    manual: '手动',
  };
  return map[value || 'paragraph'] || value || '-';
}

function getVectorStatusType(value?: string | null) {
  const map: Record<string, 'info' | 'warning' | 'success' | 'danger'> = {
    pending: 'info',
    processing: 'warning',
    success: 'success',
    failed: 'danger',
    skipped: 'info',
  };
  return map[value || 'pending'] || 'info';
}

async function fetchChunks() {
  if (!rowData.value?.id) return;
  chunkLoading.value = true;
  try {
    const res = await getKnowledgeBaseChunks({
      page: chunkPage.value,
      pageSize: chunkPageSize.value,
      knowledgeBaseId: rowData.value.id,
      keyword: chunkKeyword.value,
    });
    chunks.value = res.list;
    chunkTotal.value = res.total;
  } catch {
    ElMessage.error('获取分片列表失败');
  } finally {
    chunkLoading.value = false;
  }
}

async function fetchIndexes() {
  if (!rowData.value?.id) return;
  indexLoading.value = true;
  try {
    const res = await getKnowledgeBaseIndexes({
      page: indexPage.value,
      pageSize: indexPageSize.value,
      knowledgeBaseId: rowData.value.id,
      keyword: indexKeyword.value,
    });
    indexes.value = res.list;
    indexTotal.value = res.total;
  } catch {
    ElMessage.error('获取索引内容失败');
  } finally {
    indexLoading.value = false;
  }
}

async function fetchBaseDocument() {
  if (!rowData.value?.id) return null;
  const res = await getKnowledgeBaseDocuments({
    page: 1,
    pageSize: 20,
    knowledgeBaseId: rowData.value.id,
  });
  const document =
    res.list.find((item) => item.content?.trim()) ?? res.list[0] ?? null;
  activeDocumentId.value = document?.id ?? null;
  if (document?.content && detail.value) {
    detail.value.contentText = document.content;
  }
  return document;
}

/** 手动分片要挂到文档上；还没拿到文档 ID 时现取一次 */
async function ensureDocumentId(): Promise<number | null> {
  if (!activeDocumentId.value) await fetchBaseDocument();
  return activeDocumentId.value;
}

function onManualChunksChanged() {
  chunkPage.value = 1;
  void fetchChunks();
}

function openManualChunkEditor() {
  activeTab.value = 'content';
  manualEditorVisible.value = true;
}

defineExpose({ openManualChunkEditor });

function handleChunkSearch() {
  chunkPage.value = 1;
  void fetchChunks();
}

function handleIndexSearch() {
  indexPage.value = 1;
  void fetchIndexes();
}

function handleTabChange(name: string | number) {
  if (name === 'chunks') {
    void fetchChunks();
  }
  if (name === 'indexes') {
    void fetchIndexes();
  }
}

watch(visible, async (value) => {
  if (!value) {
    detail.value = null;
    manualEditorVisible.value = false;
    return;
  }
  activeTab.value = 'basic';
  chunkKeyword.value = '';
  chunkPage.value = 1;
  chunks.value = [];
  chunkTotal.value = 0;
  indexKeyword.value = '';
  indexPage.value = 1;
  indexes.value = [];
  indexTotal.value = 0;
  activeDocumentId.value = null;
  if (!props.row?.id) return;
  loading.value = true;
  try {
    detail.value = await getKnowledgeBase(props.row.id);
  } catch {
    ElMessage.error('获取知识库详情失败');
  } finally {
    loading.value = false;
  }
});

</script>

<template>
  <el-drawer
    v-model="visible"
    title="查看知识库"
    size="100%"
    append-to-body
    destroy-on-close
  >
    <el-tabs
      v-loading="loading"
      v-model="activeTab"
      class="knowledge-base-view"
      @tab-change="handleTabChange"
    >
      <el-tab-pane label="基础信息" name="basic">
        <el-descriptions :column="2" border>
          <el-descriptions-item label="名称">
            {{ rowData?.name || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="所属分类">
            {{ props.categoryName || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="状态">
            <el-tag :type="rowData?.isEnabled ? 'success' : 'info'">
              {{ rowData?.isEnabled ? '启用' : '停用' }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="内容类型">
            {{ getContentTypeLabel(rowData?.contentType) }}
          </el-descriptions-item>
          <el-descriptions-item label="处理阶段">
            {{ rowData?.processStage || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="解析状态">
            {{ getStatusLabel(rowData?.parseStatus) }}
          </el-descriptions-item>
          <el-descriptions-item label="分片状态">
            {{ getStatusLabel(rowData?.chunkStatus) }}
          </el-descriptions-item>
          <el-descriptions-item label="索引状态">
            {{ getStatusLabel(rowData?.indexStatus) }}
          </el-descriptions-item>
          <el-descriptions-item label="处理消息">
            {{ rowData?.lastProcessMessage || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="创建时间">
            {{ rowData?.createdAt ? formatDateTime(rowData.createdAt) : '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="更新时间">
            {{ rowData?.updatedAt ? formatDateTime(rowData.updatedAt) : '-' }}
          </el-descriptions-item>
        </el-descriptions>
      </el-tab-pane>

      <el-tab-pane label="内容" name="content">
        <div class="knowledge-base-view__content-toolbar">
          <Button
            type="primary"
            icon="Edit"
            :loading="manualLoading"
            :confirm="false"
            @click="openManualChunkEditor"
          >
            手动分片
          </Button>
        </div>

        <div
          v-if="parsedContent && !manualEditorVisible"
          class="knowledge-base-view__text"
        >
          {{ parsedContent }}
        </div>
        <el-empty v-else-if="!manualEditorVisible" description="暂无解析正文" />

        <div v-if="safeFileUrl" class="knowledge-base-view__file">
          <span>原文件：</span>
          <el-link
            type="primary"
            :href="safeFileUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ rowData?.fileName || '下载文件' }}
          </el-link>
        </div>

        <ManualChunkEditor
          v-model:visible="manualEditorVisible"
          v-model:loading="manualLoading"
          :base-id="rowData?.id ?? null"
          :base-name="rowData?.name"
          :content="rowData?.contentText || parsedContent || ''"
          :document-id="activeDocumentId"
          :ensure-document-id="ensureDocumentId"
          @changed="onManualChunksChanged"
        />
      </el-tab-pane>

      <el-tab-pane label="分片内容" name="chunks">
        <div class="knowledge-base-view__chunk-toolbar">
          <Input
            v-model="chunkKeyword"
            :trim="false"
            clearable
            placeholder="搜索标题/内容"
            @enter="handleChunkSearch"
          />
          <Button
            type="primary"
            icon="Search"
            :confirm="false"
            @click="handleChunkSearch"
          >
            查询
          </Button>
          <Button
            :confirm="false"
            @click="
              chunkKeyword = '';
              handleChunkSearch();
            "
          >
            重置
          </Button>
        </div>

        <el-table v-loading="chunkLoading" :data="chunks" border stripe>
          <el-table-column prop="chunkIndex" label="序号" width="90" />
          <el-table-column prop="title" label="标题" min-width="180" />
          <el-table-column prop="sectionPath" label="章节路径" min-width="200">
            <template #default="{ row }">
              {{ row.sectionPath || '-' }}
            </template>
          </el-table-column>
          <el-table-column prop="blockType" label="内容块" width="100">
            <template #default="{ row }">
              <el-tag type="info">{{
                getChunkBlockTypeLabel(row.blockType)
              }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="content" label="内容" min-width="420">
            <template #default="{ row }">
              <div class="knowledge-base-view__chunk-content">
                {{ row.content || '-' }}
              </div>
            </template>
          </el-table-column>
          <el-table-column prop="tokenCount" label="字符数" width="100" />
          <el-table-column prop="vectorStatus" label="向量状态" width="120">
            <template #default="{ row }">
              <el-tooltip
                v-if="row.vectorError"
                :content="row.vectorError"
                placement="top"
              >
                <el-tag :type="getVectorStatusType(row.vectorStatus)">
                  {{ getVectorStatusLabel(row.vectorStatus) }}
                </el-tag>
              </el-tooltip>
              <el-tag v-else :type="getVectorStatusType(row.vectorStatus)">
                {{ getVectorStatusLabel(row.vectorStatus) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="vectorizedAt" label="向量化时间" width="180">
            <template #default="{ row }">
              {{ row.vectorizedAt ? formatDateTime(row.vectorizedAt) : '-' }}
            </template>
          </el-table-column>
          <el-table-column prop="updatedAt" label="更新时间" width="180">
            <template #default="{ row }">
              {{ row.updatedAt ? formatDateTime(row.updatedAt) : '-' }}
            </template>
          </el-table-column>
        </el-table>

        <div class="knowledge-base-view__pagination">
          <el-pagination
            v-model:current-page="chunkPage"
            v-model:page-size="chunkPageSize"
            :total="chunkTotal"
            :page-sizes="[10, 20, 50]"
            layout="total, sizes, prev, pager, next"
            @current-change="fetchChunks"
            @size-change="handleChunkSearch"
          />
        </div>
      </el-tab-pane>

      <el-tab-pane label="索引内容" name="indexes">
        <div class="knowledge-base-view__chunk-toolbar">
          <Input
            v-model="indexKeyword"
            :trim="false"
            clearable
            placeholder="搜索标题/索引文本"
            @enter="handleIndexSearch"
          />
          <Button
            type="primary"
            icon="Search"
            :confirm="false"
            @click="handleIndexSearch"
          >
            查询
          </Button>
          <Button
            :confirm="false"
            @click="
              indexKeyword = '';
              handleIndexSearch();
            "
          >
            重置
          </Button>
        </div>

        <el-table v-loading="indexLoading" :data="indexes" border stripe>
          <el-table-column prop="chunkIndex" label="序号" width="90" />
          <el-table-column prop="title" label="标题" min-width="180" />
          <el-table-column prop="sectionPath" label="章节路径" min-width="200">
            <template #default="{ row }">
              {{ row.sectionPath || '-' }}
            </template>
          </el-table-column>
          <el-table-column prop="blockType" label="内容块" width="100">
            <template #default="{ row }">
              <el-tag type="info">{{
                getChunkBlockTypeLabel(row.blockType)
              }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="indexText" label="索引文本" min-width="520">
            <template #default="{ row }">
              <pre class="knowledge-base-view__index-text">{{
                row.indexText || '-'
              }}</pre>
            </template>
          </el-table-column>
          <el-table-column prop="vectorStatus" label="索引状态" width="120">
            <template #default="{ row }">
              <el-tooltip
                v-if="row.vectorError"
                :content="row.vectorError"
                placement="top"
              >
                <el-tag :type="getVectorStatusType(row.vectorStatus)">
                  {{ getVectorStatusLabel(row.vectorStatus) }}
                </el-tag>
              </el-tooltip>
              <el-tag v-else :type="getVectorStatusType(row.vectorStatus)">
                {{ getVectorStatusLabel(row.vectorStatus) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="vectorId" label="Vector ID" min-width="260">
            <template #default="{ row }">
              <span class="knowledge-base-view__mono">{{
                row.vectorId || '-'
              }}</span>
            </template>
          </el-table-column>
          <el-table-column
            prop="indexedContentHash"
            label="Hash"
            min-width="220"
          >
            <template #default="{ row }">
              <el-tooltip
                v-if="
                  row.indexedContentHash &&
                  row.indexedContentHash !== row.currentContentHash
                "
                content="当前索引文本与已写入 Hash 不一致，需要重新索引"
                placement="top"
              >
                <el-tag type="warning">待更新</el-tag>
              </el-tooltip>
              <span class="knowledge-base-view__mono">
                {{ row.indexedContentHash || row.currentContentHash || '-' }}
              </span>
            </template>
          </el-table-column>
          <el-table-column prop="vectorizedAt" label="向量化时间" width="180">
            <template #default="{ row }">
              {{ row.vectorizedAt ? formatDateTime(row.vectorizedAt) : '-' }}
            </template>
          </el-table-column>
        </el-table>

        <div class="knowledge-base-view__pagination">
          <el-pagination
            v-model:current-page="indexPage"
            v-model:page-size="indexPageSize"
            :total="indexTotal"
            :page-sizes="[10, 20, 50]"
            layout="total, sizes, prev, pager, next"
            @current-change="fetchIndexes"
            @size-change="handleIndexSearch"
          />
        </div>
      </el-tab-pane>
    </el-tabs>

    <template #footer>
      <div class="knowledge-base-view__footer">
        <Button @click="visible = false">关闭</Button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.knowledge-base-view {
  min-height: 100%;
}

.knowledge-base-view__text {
  min-height: 320px;
  padding: 12px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.knowledge-base-view__content-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.knowledge-base-view__file {
  display: flex;
  align-items: center;
  margin-top: 12px;
  min-height: 48px;
}

.knowledge-base-view__chunk-toolbar {
  display: flex;
  gap: 12px;
  max-width: 560px;
  margin-bottom: 12px;
}

.knowledge-base-view__chunk-content {
  line-height: 1.6;
  word-break: break-word;
}

.knowledge-base-view__index-text {
  max-height: 180px;
  padding: 8px;
  margin: 0;
  overflow: auto;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  background: #fafafa;
  color: #303133;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.knowledge-base-view__mono {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  word-break: break-all;
}

.knowledge-base-view__pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.knowledge-base-view__footer {
  display: flex;
  justify-content: flex-end;
}
</style>
