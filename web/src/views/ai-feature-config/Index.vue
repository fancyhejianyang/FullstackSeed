<script setup lang="ts">
import { ref } from 'vue';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import Table, { type TableColumn } from '@/components/Table.vue';
import type { FormField } from '@/components/Form.vue';
import { formatDateTime } from '@/utils/format';
import {
  batchDeleteAiFeatureConfigs,
  deleteAiFeatureConfig,
  getAiFeatureConfigs,
  type AiFeatureConfig,
  type AiFeatureType,
  type QueryAiFeatureConfigParams,
} from '@/api/aiFeatureConfig';
import Edit from './Edit.vue';

const tableRef = ref<{
  refresh: () => Promise<void>;
  runBatchDelete: () => Promise<void>;
}>();

const featureTypeOptions = [
  { label: '聊天', value: 'chat' },
  { label: '内容创作', value: 'contentCreation' },
  { label: '热点发现与推荐', value: 'topicDiscovery' },
  { label: '提示词总结', value: 'visualPrompt' },
  { label: '图片生成', value: 'imageGeneration' },
  { label: '视频生成', value: 'videoGeneration' },
  { label: '文档解析', value: 'documentParse' },
  { label: 'OCR', value: 'ocr' },
  { label: 'LLM 重排', value: 'rerank' },
];

const responseFormatMap: Record<string, string> = {
  text: '文本',
  json: 'JSON',
  markdown: 'Markdown',
};

const columns: TableColumn[] = [
  { prop: 'id', label: '配置 ID', width: 90 },
  { prop: 'name', label: '配置名称', minWidth: 180 },
  { prop: 'featureType', label: '功能类型', width: 120, slot: true },
  { prop: 'executeMode', label: '执行方式', width: 120, slot: true },
  { prop: 'providerName', label: '配置/账号', minWidth: 160, slot: true },
  { prop: 'model', label: '模型', minWidth: 160, slot: true },
  { prop: 'temperature', label: '温度', width: 90, slot: true },
  { prop: 'enableThinking', label: 'Think 模式', width: 105, slot: true },
  { prop: 'responseFormat', label: '返回格式', width: 120, slot: true },
  { prop: 'isEnabled', label: '状态', width: 90, slot: true },
  { prop: 'description', label: '描述', minWidth: 180 },
  { prop: 'updatedAt', label: '更新时间', width: 180, slot: true },
];

const searchFields: FormField[] = [
  {
    prop: 'featureType',
    label: '功能类型',
    type: 'select',
    placeholder: '请选择功能类型',
    options: [{ label: '全部', value: '' }, ...featureTypeOptions],
  },
  {
    prop: 'isEnabled',
    label: '启用状态',
    type: 'select',
    options: [
      { label: '全部', value: '' },
      { label: '启用', value: true },
      { label: '停用', value: false },
    ],
  },
  {
    prop: 'keyword',
    label: '关键词',
    type: 'input',
    placeholder: '配置/账号/模型',
  },
];

const editVisible = ref(false);
const editingRow = ref<AiFeatureConfig | null>(null);

function fetchConfigs(params: Record<string, unknown>) {
  return getAiFeatureConfigs(params as QueryAiFeatureConfigParams);
}

function openCreate() {
  editingRow.value = null;
  editVisible.value = true;
}

function handleEdit(row: AiFeatureConfig) {
  editingRow.value = row;
  editVisible.value = true;
}

function deleteRequest(row: AiFeatureConfig) {
  return deleteAiFeatureConfig(row.id);
}

async function batchDeleteRequest(payload: { ids: Array<string | number> }) {
  await batchDeleteAiFeatureConfigs(payload.ids);
}

function getFeatureLabel(value: AiFeatureType) {
  return (
    featureTypeOptions.find((item) => item.value === value)?.label || value
  );
}
</script>

<template>
  <PageContainer title="AI 功能配置">
    <Table
      ref="tableRef"
      :columns="columns"
      :search-fields="searchFields"
      :request="fetchConfigs"
      :checkAble="true"
      :show-view="false"
      :delete-request="deleteRequest"
      :batch-delete-request="batchDeleteRequest"
      action-width="190"
      @edit="handleEdit"
    >
      <template #toolbar>
        <Button type="primary" icon="Plus" @click="openCreate">新增配置</Button>
        <Button
          icon="Delete"
          type="danger"
          :confirm="false"
          @click="tableRef?.runBatchDelete()"
        >
          批量删除
        </Button>
      </template>

      <template #column-featureType="{ row }">
        {{ getFeatureLabel(row.featureType) }}
      </template>

      <template #column-executeMode="{ row }">
        {{
          row.featureType === 'rerank'
            ? 'LLM 评分'
            : ['ocr', 'documentParse'].includes(row.featureType) &&
                row.useMineru
              ? 'MinerU'
              : '模型'
        }}
      </template>

      <template #column-providerName="{ row }">
        {{
          ['ocr', 'documentParse'].includes(row.featureType) && row.useMineru
            ? row.mineruConfigName || '-'
            : row.providerName || '-'
        }}
      </template>

      <template #column-model="{ row }">
        {{ row.model || '-' }}
      </template>

      <template #column-temperature="{ row }">
        {{
          ['imageGeneration', 'videoGeneration'].includes(row.featureType)
            ? '不适用'
            : row.featureType === 'rerank'
              ? '固定 0'
              : row.temperature
        }}
      </template>

      <template #column-enableThinking="{ row }">
        <el-tag
          :type="
            [
              'rerank',
              'visualPrompt',
              'imageGeneration',
              'videoGeneration',
            ].includes(row.featureType)
              ? 'info'
              : row.enableThinking
                ? 'success'
                : 'info'
          "
        >
          {{
            [
              'rerank',
              'visualPrompt',
              'imageGeneration',
              'videoGeneration',
            ].includes(row.featureType)
              ? '不适用'
              : row.enableThinking
                ? '开启'
                : '关闭'
          }}
        </el-tag>
      </template>

      <template #column-responseFormat="{ row }">
        {{
          ['imageGeneration', 'videoGeneration'].includes(row.featureType)
            ? '不适用'
            : ['rerank', 'visualPrompt'].includes(row.featureType)
              ? 'JSON（固定）'
              : responseFormatMap[row.responseFormat] || row.responseFormat
        }}
      </template>

      <template #column-isEnabled="{ row }">
        <el-tag :type="row.isEnabled ? 'success' : 'info'">
          {{ row.isEnabled ? '启用' : '停用' }}
        </el-tag>
      </template>

      <template #column-updatedAt="{ row }">
        {{ formatDateTime(row.updatedAt) }}
      </template>
    </Table>

    <Edit
      v-model:visible="editVisible"
      :row="editingRow"
      @success="tableRef?.refresh()"
    />
  </PageContainer>
</template>
