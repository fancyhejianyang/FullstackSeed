<script setup lang="ts">
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Table, { type TableColumn } from '@/components/Table.vue';
import Button from '@/components/Button.vue';
import type { FormField } from '@/components/Form.vue';
import { getPermissionActionColor } from '@/utils/permission';
import { getShops, testShopConnection, updateShop, type ChannelShop } from '@/api/channelShop';
import Edit from './Edit.vue';

const tableRef = ref<{ refresh: () => Promise<void> }>();
const editVisible = ref(false);
const editingRow = ref<ChannelShop | null>(null);
const columns: TableColumn[] = [
  { prop: 'name', label: '店铺名称', minWidth: 180 },
  { prop: 'regionLabel', label: '站点', width: 180 },
  { prop: 'mallId', label: 'Mall ID', width: 140 },
  { prop: 'statusLabel', label: '授权状态', width: 120 },
  { prop: 'credentials', label: '凭据', width: 180, slot: true },
  { prop: 'isEnabled', label: '启用', width: 90, slot: true },
];
const searchFields: FormField[] = [{ prop: 'keyword', label: '店铺', type: 'input', placeholder: '店铺名称或 Mall ID' }];

async function fetchShops(params: Record<string, unknown>) {
  const all = await getShops();
  const keyword = String(params.keyword ?? '').trim().toLowerCase();
  const filtered = keyword ? all.filter((shop) => `${shop.name} ${shop.mallId ?? ''}`.toLowerCase().includes(keyword)) : all;
  const page = Number(params.page ?? 1);
  const pageSize = Number(params.pageSize ?? 10);
  return { list: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length };
}

function openCreate() { editingRow.value = null; editVisible.value = true; }
function openEdit(row: ChannelShop) { editingRow.value = row; editVisible.value = true; }

async function checkConnection(row: ChannelShop) {
  await testShopConnection(row.id);
  ElMessage.success('店铺连接成功');
  await tableRef.value?.refresh();
}

async function toggleEnabled(row: ChannelShop) {
  await updateShop(row.id, { isEnabled: !row.isEnabled });
  ElMessage.success(row.isEnabled ? '店铺已停用' : '店铺已启用');
  await tableRef.value?.refresh();
}
</script>

<template>
  <PageContainer title="渠道店铺">
    <Table ref="tableRef" perm-module="shop" :columns="columns" :search-fields="searchFields" :request="fetchShops" :show-view="false" :show-edit="false" :show-delete="false">
      <template #toolbar><Button perm="Shop.create" @click="openCreate">添加 Temu 店铺</Button></template>
      <template #column-credentials="{ row }">App Secret {{ row.hasAppSecret ? '已配置' : '未配置' }} · Token {{ row.hasAccessToken ? '已配置' : '未配置' }}</template>
      <template #column-isEnabled="{ row }">{{ row.isEnabled ? '启用' : '停用' }}</template>
      <template #actions="{ row }">
        <Button perm="Shop.update" link icon="" :auto-type="false" :type="getPermissionActionColor('Shop.update')" @click="openEdit(row)">编辑</Button>
        <Button perm="Shop.update" link icon="" :auto-type="false" :type="getPermissionActionColor('Shop.update')" :confirm="false" @click="checkConnection(row)">测试连接</Button>
        <Button perm="Shop.update" link icon="" :auto-type="false" :type="getPermissionActionColor('Shop.update')" :confirm="false" @click="toggleEnabled(row)">{{ row.isEnabled ? '停用' : '启用' }}</Button>
      </template>
    </Table>
    <Edit v-model:visible="editVisible" :row="editingRow" @success="tableRef?.refresh()" />
  </PageContainer>
</template>
