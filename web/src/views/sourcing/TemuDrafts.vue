<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Table, { type TableColumn } from '@/components/Table.vue';
import type { FormField } from '@/components/Form.vue';
import Button from '@/components/Button.vue';
import { getPermissionActionColor } from '@/utils/permission';
import { approveTemuListingDraft, getTemuListingDraft, listTemuListingDrafts, submitTemuListingDraftReview, type TemuListingDraft } from '@/api/sourcing';
import TemuDraftEdit from './TemuDraftEdit.vue';

const route = useRoute();
const router = useRouter();
const tableRef = ref<{ refresh: () => Promise<void> }>();
const editVisible = ref(false);
const editingRow = ref<TemuListingDraft | null>(null);
const columns: TableColumn[] = [
  { prop: 'title', label: 'Temu 商品标题', minWidth: 260 },
  { prop: 'sourceOfferId', label: '1688 商品 ID', width: 150 },
  { prop: 'shopName', label: '目标店铺', width: 170 },
  { prop: 'categoryId', label: 'Temu 类目 ID', width: 140 },
  { prop: 'status', label: '状态', width: 150, slot: true },
  { prop: 'updatedAt', label: '更新时间', width: 180 },
];
const searchFields: FormField[] = [
  { prop: 'keyword', label: '标题', type: 'input', placeholder: '搜索 Temu 商品标题' },
  { prop: 'status', label: '状态', type: 'select', options: [
    { label: '全部', value: '' },
    { label: '草稿', value: 'draft' },
    { label: '待审核', value: 'pending_review' },
    { label: '审核通过待刊登', value: 'approved' },
  ] },
];

function fetchDrafts(params: Record<string, unknown>) {
  return listTemuListingDrafts(params as { page?: number; pageSize?: number; status?: string; keyword?: string });
}

function statusLabel(status: TemuListingDraft['status']) {
  return status === 'pending_review' ? '待审核' : status === 'approved' ? '审核通过待刊登' : '草稿';
}

function openEdit(row: TemuListingDraft) {
  editingRow.value = row;
  editVisible.value = true;
}

async function submitReview(row: TemuListingDraft) {
  await submitTemuListingDraftReview(row.id);
  ElMessage.success('已提交人工审核');
  await tableRef.value?.refresh();
}

async function approve(row: TemuListingDraft) {
  await approveTemuListingDraft(row.id);
  ElMessage.success('审核通过');
  await tableRef.value?.refresh();
}

async function openRequestedDraft() {
  const id = Number(route.query.edit);
  if (!Number.isInteger(id) || id < 1) return;
  editingRow.value = await getTemuListingDraft(id);
  editVisible.value = true;
  const query = { ...route.query };
  delete query.edit;
  await router.replace({ query });
}

onMounted(openRequestedDraft);
</script>

<template>
  <PageContainer title="Temu 刊登草稿">
    <Table
      ref="tableRef"
      perm-module="sourcing"
      :columns="columns"
      :search-fields="searchFields"
      :request="fetchDrafts"
      :show-view="false"
      :show-edit="false"
      :show-delete="false"
    >
      <template #toolbar>
        <Button icon="Back" :confirm="false" @click="router.push('/sourcing')">返回 1688 选品</Button>
      </template>
      <template #column-status="{ row }">{{ statusLabel(row.status) }}</template>
      <template #actions="{ row }">
        <Button perm="Sourcing.update" link icon="" :auto-type="false" :type="getPermissionActionColor('Sourcing.update')" @click="openEdit(row)">编辑</Button>
        <Button v-if="row.status === 'draft'" perm="Sourcing.update" link icon="" :auto-type="false" :type="getPermissionActionColor('Sourcing.update')" :confirm="false" @click="submitReview(row)">提交审核</Button>
        <Button v-if="row.status === 'pending_review'" perm="Sourcing.update" link icon="" :auto-type="false" :type="getPermissionActionColor('Sourcing.update')" :confirm="false" @click="approve(row)">审核通过</Button>
      </template>
    </Table>
    <TemuDraftEdit v-model:visible="editVisible" :row="editingRow" @success="tableRef?.refresh()" />
  </PageContainer>
</template>
