<script setup lang="ts">
import { computed, ref } from 'vue';
import { Delete } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  deleteMiaoshouFullItems,
  deleteMiaoshouPublicItems,
  listMiaoshouFullBoxItems,
  listMiaoshouPublicItems,
  publishMiaoshouFullItems,
  type MiaoshouFullItem,
} from '@/api/sourcing';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import type { WorkRow } from '../types';
import { boxDetailId, itemId, rowKey, rowShopIds, shopName, unwrapData, unwrapPublish } from './rows';
import { retryOnRateLimit, toastError } from './request-utils';

const props = defineProps<{
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>;
  /** 当前在右侧编辑的商品（rowKey），列表里高亮它 */
  activeKey?: string | null;
  /** 没认领店铺时的兜底发布店铺 */
  shopId?: number;
}>();

const emit = defineEmits<{
  (event: 'choose', row: MiaoshouFullItem | WorkRow): void;
  /** 切换采集箱来源：父组件要重置右侧编辑区 */
  (event: 'source-changed'): void;
  /** 有商品被删除（含删除中的编辑对象 ID），父组件按需清掉右侧编辑区 */
  (event: 'deleted', ids: number[]): void;
}>();

const PAGE_SIZE = 20;
const source = ref<'noClaimed' | 'fullBox'>('fullBox');
const rows = ref<MiaoshouFullItem[]>([]);
const loading = ref(false);
const pageNo = ref(1);
const total = ref(0);
const keyword = ref('');
/** 列表勾选的商品 ID：全托箱是 collectBoxDetailId（发布/删除都用它），公共箱是 commonCollectBoxDetailId。 */
const selectedIds = ref<Set<number>>(new Set());

function rowSelectedId(row: MiaoshouFullItem): number {
  return source.value === 'fullBox' ? boxDetailId(row) : itemId(row);
}

const deleteLoading = ref(false);

/** 删除勾选商品：妙手接口物理删除，不可恢复，必须二次确认 */
async function deleteSelected() {
  const ids = [...selectedIds.value];
  if (!ids.length) return;
  try {
    await ElMessageBox.confirm(`确定删除选中的 ${ids.length} 个商品吗？删除后不可恢复。`, '删除采集商品', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch { return; }
  await doDelete(ids);
}

async function deleteOne(row: MiaoshouFullItem) {
  const id = rowSelectedId(row);
  if (!id) return;
  try {
    await ElMessageBox.confirm(
      `确定删除「${String(row.title || `商品 ${id}`).slice(0, 30)}」吗？删除后不可恢复。`,
      '删除采集商品',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
  } catch { return; }
  await doDelete([id]);
}

async function doDelete(ids: number[]) {
  deleteLoading.value = true;
  try {
    const response = source.value === 'fullBox'
      ? await retryOnRateLimit(() => deleteMiaoshouFullItems(ids))
      : await retryOnRateLimit(() => deleteMiaoshouPublicItems(ids));
    if (response?.code !== 'success') {
      throw new Error(response?.message || '妙手返回删除失败');
    }
    // 全托接口按条返回结果：successNum / failNum / errorMap（键为失败的 ID）
    const payload = (response?.data ?? {}) as { successNum?: number; failNum?: number; errorMap?: Record<string, string>; errorMsg?: string };
    const failedIds = Object.keys(payload?.errorMap ?? {}).map(Number);
    const removedIds = ids.filter((id) => !failedIds.includes(id));
    if (payload?.failNum) {
      ElMessage.warning({
        message: `删除完成：成功 ${payload.successNum ?? removedIds.length} 个，失败 ${payload.failNum} 个（${payload.errorMsg || '部分商品不存在或已删除'}）`,
        duration: 8000,
      });
    } else {
      ElMessage.success(`已删除 ${ids.length} 个商品`);
    }
    // 只通知真正删掉的 ID，父组件按需清掉正被编辑的对象
    if (removedIds.length) emit('deleted', removedIds);
    selectedIds.value = new Set([...selectedIds.value].filter((id) => !ids.includes(id)));
    await loadItems();
  } catch (error) {
    toastError(error, '删除失败，请重试');
  } finally {
    deleteLoading.value = false;
  }
}
const publishLoading = ref(false);

const visibleRows = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  if (!term) return rows.value;
  return rows.value.filter((row) => String(row.title ?? '').toLowerCase().includes(term) || String(itemId(row)).includes(term));
});

async function loadItems() {
  loading.value = true;
  clearSelection();
  try {
    if (source.value === 'fullBox') {
      const data = unwrapData(await retryOnRateLimit(() => listMiaoshouFullBoxItems({ pageNo: pageNo.value, pageSize: PAGE_SIZE })));
      rows.value = data?.detailList ?? data?.list ?? [];
      total.value = (pageNo.value - 1) * PAGE_SIZE + rows.value.length + (rows.value.length >= PAGE_SIZE ? 1 : 0);
    } else {
      const data = unwrapData(await retryOnRateLimit(() => listMiaoshouPublicItems({ pageNo: pageNo.value, pageSize: PAGE_SIZE, filter: { tabPaneName: 'noClaimed' } })));
      rows.value = data?.detailList ?? data?.list ?? data?.records ?? data?.items ?? [];
      total.value = Number(data?.total ?? data?.totalCount ?? rows.value.length);
    }
  } catch (error) { toastError(error, '获取妙手采集箱失败'); }
  finally { loading.value = false; }
}

function switchSource() {
  pageNo.value = 1;
  emit('source-changed');
  void loadItems();
}

function toggleSelect(id: number) {
  if (!id) return;
  const next = new Set(selectedIds.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  selectedIds.value = next;
}

function clearSelection() {
  selectedIds.value = new Set();
}

/** 批量发布：按"商品已认领的店铺"分组提交，妙手只接受对应店铺。 */
async function publishSelected() {
  if (!selectedIds.value.size) return;
  const groups = new Map<number, number[]>();
  for (const row of rows.value) {
    const id = boxDetailId(row);
    if (!selectedIds.value.has(id)) continue;
    for (const shop of rowShopIds(row, props.shopId)) {
      const list = groups.get(shop) ?? [];
      list.push(id);
      groups.set(shop, list);
    }
  }
  if (!groups.size) { ElMessage.warning('这些商品还没有认领店铺，无法发布'); return; }

  publishLoading.value = true;
  const failures: string[] = [];
  let published = 0;
  try {
    for (const [shop, ids] of groups) {
      const publishKey = idempotencyKeyFor('miaoshou-publish', `${shop}-${ids.join(',')}`);
      const response = await publishMiaoshouFullItems({ shopIds: [shop], detailIds: ids, waitMs: 24000 }, { idempotencyKey: publishKey });
      releaseIdempotencyKey('miaoshou-publish', `${shop}-${ids.join(',')}`);
      const result = unwrapPublish(response);
      published += Number(result.published ?? 0);
      for (const item of result.list ?? []) {
        if (item.status === 'success') continue;
        failures.push(`${shopName(props.shops, shop)} · ${String(item.title ?? item.detailId).slice(0, 18)}：${item.reason || '发布未完成'}`);
      }
    }
    if (published) ElMessage.success(`${published} 个商品已发布到店铺后台，到 Temu 卖家中心提交审核后上线`);
    if (failures.length) ElMessage.warning({ message: `有 ${failures.length} 个未发布成功：${failures.slice(0, 3).join('；')}${failures.length > 3 ? ' …' : ''}`, duration: 8000 });
    clearSelection();
    await loadItems();
  } catch (error) {
    toastError(error, '发布失败');
  } finally { publishLoading.value = false; }
}

defineExpose({ loadItems });
</script>

<template>
  <section class="pw-list">
    <header class="list-head">
      <div class="list-title">
        <h3>{{ source === 'fullBox' ? '妙手 Temu 全托采集箱' : '公共采集箱 · 未认领' }}</h3>
        <el-radio-group v-model="source" size="small" @change="switchSource">
          <el-radio-button value="fullBox">全托箱</el-radio-button>
          <el-radio-button value="noClaimed">公共箱</el-radio-button>
        </el-radio-group>
      </div>
      <div class="list-tools">
        <el-input v-model="keyword" size="small" placeholder="按标题或 ID 过滤" clearable />
        <el-button size="small" :loading="loading" @click="loadItems">刷新</el-button>
      </div>
      <div v-if="selectedIds.size" class="batch-bar">
        <span class="hint">已选 {{ selectedIds.size }} 个</span>
        <div class="batch-actions">
          <el-button v-if="source === 'fullBox'" size="small" type="primary" :loading="publishLoading" @click="publishSelected">发布</el-button>
          <el-button size="small" type="danger" plain :loading="deleteLoading" @click="deleteSelected">删除</el-button>
          <el-button size="small" text @click="clearSelection">取消</el-button>
        </div>
      </div>
    </header>

    <el-scrollbar class="list-body" v-loading="loading">
      <div
        v-for="row in visibleRows"
        :key="rowKey(row)"
        class="row"
        :class="{ active: activeKey && rowKey(row) === activeKey, picked: selectedIds.has(rowSelectedId(row)) }"
        @click="emit('choose', row)"
      >
        <el-checkbox
          class="row-check"
          :model-value="selectedIds.has(rowSelectedId(row))"
          @click.stop
          @change="toggleSelect(rowSelectedId(row))"
        />
        <el-image v-if="row.thumbnail || (row.imgUrls as string[] | undefined)?.[0]" :src="row.thumbnail || (row.imgUrls as string[])[0]" fit="cover" />
        <div v-else class="row-placeholder">无图</div>
        <div class="row-main">
          <div class="row-title">{{ row.title || `商品 ${itemId(row)}` }}</div>
          <div class="row-meta">
            ID {{ itemId(row) }}<span v-if="row.price"> · 采集价 {{ row.price }}</span><span v-if="rowShopIds(row, props.shopId).length"> · {{ rowShopIds(row, props.shopId).map((id) => shopName(props.shops, id)).join('、') }}</span>
          </div>
        </div>
        <el-tooltip content="删除" placement="top">
          <el-button
            class="row-delete"
            link
            type="danger"
            :icon="Delete"
            @click.stop="deleteOne(row)"
          />
        </el-tooltip>
      </div>
      <el-empty v-if="!visibleRows.length && !loading" :description="source === 'fullBox' ? '全托采集箱暂无商品' : '公共箱没有未认领商品'" :image-size="70" />
    </el-scrollbar>
    <div class="list-foot">
      <el-pagination v-model:current-page="pageNo" small layout="prev, pager, next" :total="total" :page-size="PAGE_SIZE" @current-change="loadItems" />
    </div>
  </section>
</template>

<style scoped>
.pw-list{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.list-head{padding:12px;border-bottom:1px solid var(--el-border-color-lighter);display:flex;flex-direction:column;gap:8px}
.list-title{display:flex;align-items:center;justify-content:space-between;gap:8px}
.list-title h3{margin:0;font-size:13px}
.list-tools{display:flex;gap:8px}
.batch-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:6px;background:var(--el-color-primary-light-9);flex-wrap:nowrap;white-space:nowrap}
.batch-actions{display:flex;gap:4px;align-items:center}
.list-body{flex:1;min-height:0}
.row{display:flex;gap:8px;padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--el-border-color-lighter)}
.row.picked{background:var(--el-color-primary-light-9)}
.row-check{flex:none;margin-top:14px}
.row:hover{background:var(--el-fill-color-light)}
.row.active{background:var(--el-color-primary-light-9);box-shadow:inset 2px 0 0 var(--el-color-primary)}
.row .el-image,.row-placeholder{width:46px;height:46px;border-radius:6px;flex:none;background:var(--el-fill-color-light);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--el-text-color-placeholder)}
.row-main{min-width:0}
.row-title{font-size:12px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.row-meta{font-size:11px;color:var(--el-text-color-placeholder);margin-top:4px}
.row-delete{flex:none;align-self:center;opacity:0;transition:opacity .15s}
.row:hover .row-delete,.row-delete:focus-visible{opacity:1}
.list-foot{padding:8px;border-top:1px solid var(--el-border-color-lighter);display:flex;justify-content:center}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
