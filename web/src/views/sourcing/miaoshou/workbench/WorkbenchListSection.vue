<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Delete } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  deleteCollectedSourcingProducts,
  deleteMiaoshouFullItems,
  deleteMiaoshouPublicItems,
  listCollectedSourcingProducts,
  listMiaoshouFullBoxItems,
  listMiaoshouPublicItems,
  publishMiaoshouFullItems,
  type MiaoshouFullItem,
} from '@/api/sourcing';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import type { WorkRow } from '../types';
import { boxDetailId, itemId, rowKey, rowShopIds, shopName, unwrapData, unwrapPublish } from './rows';
import { retryOnRateLimit, toastError } from './request-utils';
import { fromSourcing } from './table-rows';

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
/** 三个来源和「商品处理」页一致：1688 采集库 / 妙手全托箱 / 妙手公共箱 */
type ListSource = 'fullBox' | 'noClaimed' | 'ali1688';
const SOURCE_KEY = 'miaoshou.temu.sidebar.source.v1';
const SOURCES: ListSource[] = ['ali1688', 'fullBox', 'noClaimed'];
/** 记住上次选的来源：从 1688 采集库一路编辑下来，不用每次回来重新点 */
function loadSource(): ListSource {
  try {
    const saved = localStorage.getItem(SOURCE_KEY);
    if (saved && (SOURCES as string[]).includes(saved)) return saved as ListSource;
  } catch { /* 隐私模式下读不到就用默认 */ }
  return 'fullBox';
}
function rememberSource() {
  try { localStorage.setItem(SOURCE_KEY, source.value); } catch { /* 存不了不影响使用 */ }
}
const source = ref<ListSource>(loadSource());
const rows = ref<Array<MiaoshouFullItem | WorkRow>>([]);
const loading = ref(false);
const pageNo = ref(1);
const total = ref(0);
const keyword = ref('');
/** 列表勾选的商品 ID：全托箱是 collectBoxDetailId（发布/删除都用它），公共箱是 commonCollectBoxDetailId。 */
const selectedIds = ref<Set<number>>(new Set());

/** 1688 采集库的行是 WorkRow（kind=ali1688），其余是妙手原始条目 */
function isAliRow(row: MiaoshouFullItem | WorkRow): boolean {
  return (row as WorkRow).kind === 'ali1688';
}
/** 删除/发布用 ID：1688 是 offerId，全托箱是明细 ID，公共箱是公共箱 ID */
function rowSelectedId(row: MiaoshouFullItem | WorkRow): number {
  if (isAliRow(row)) return Number((row as WorkRow).id) || 0;
  if (source.value === 'fullBox') return boxDetailId(row as MiaoshouFullItem);
  return itemId(row as MiaoshouFullItem);
}
function displayThumb(row: MiaoshouFullItem | WorkRow): string {
  const work = row as WorkRow;
  if (Array.isArray(work.images) && work.images[0]) return work.images[0];
  const item = row as MiaoshouFullItem;
  return String(item.thumbnail ?? item.imgUrls?.[0] ?? '');
}
function displayId(row: MiaoshouFullItem | WorkRow): number {
  return isAliRow(row) ? Number((row as WorkRow).id) || 0 : itemId(row as MiaoshouFullItem);
}
/** 一行元信息：ID · 采集价 · 来源/店铺（1688 没有认领店铺，标来源即可） */
function metaText(row: MiaoshouFullItem | WorkRow): string {
  const parts = [`ID ${displayId(row)}`];
  const price = (row as Record<string, any>).price ?? (row as Record<string, any>).raw?.price;
  if (price) parts.push(`采集价 ${price}`);
  if (isAliRow(row)) parts.push('1688 采集库');
  else {
    const shops = rowShopIds(row as MiaoshouFullItem, props.shopId);
    if (shops.length) parts.push(shops.map((id) => shopName(props.shops, id)).join('、'));
  }
  return parts.join(' · ');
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

async function deleteOne(row: MiaoshouFullItem | WorkRow) {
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
    if (source.value === 'ali1688') {
      await deleteCollectedSourcingProducts(ids);
      ElMessage.success(`已删除 ${ids.length} 个采集商品`);
      emit('deleted', ids);
      selectedIds.value = new Set([...selectedIds.value].filter((id) => !ids.includes(id)));
      await loadItems();
      return;
    }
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
  return rows.value.filter((row) => String(row.title ?? '').toLowerCase().includes(term) || String(displayId(row)).includes(term));
});

/**
 * 上一次成功拉到的列表：从商品处理页点「查看」进来时，左侧先渲染它，
 * 再后台刷新。否则每次进编辑页都要盯着空列表转圈，等妙手接口返回。
 * 只做"铺底"，永远会重新拉一次，所以不存在看到旧数据不更新的问题。
 */
const listCache = new Map<string, { rows: any[]; total: number }>();
/** 有缓存铺底时的后台刷新标记：只在「刷新」按钮上转圈，不遮列表 */
const refreshing = ref(false);

async function loadItems() {
  const cacheKey = `${source.value}|${pageNo.value}|${props.shopId ?? 0}`;
  const cached = listCache.get(cacheKey);
  if (cached) {
    rows.value = cached.rows;
    total.value = cached.total;
    loading.value = false;
    refreshing.value = true;
  } else {
    loading.value = true;
  }
  clearSelection();
  try {
    if (source.value === 'ali1688') {
      const data = unwrapData(await listCollectedSourcingProducts({ page: pageNo.value, pageSize: PAGE_SIZE }));
      rows.value = ((data?.list ?? []) as any[]).map((item) => fromSourcing(item, { shopId: props.shopId }));
      total.value = Number(data?.total ?? rows.value.length);
    } else if (source.value === 'fullBox') {
      const data = unwrapData(await retryOnRateLimit(() => listMiaoshouFullBoxItems({ pageNo: pageNo.value, pageSize: PAGE_SIZE })));
      rows.value = data?.detailList ?? data?.list ?? [];
      total.value = (pageNo.value - 1) * PAGE_SIZE + rows.value.length + (rows.value.length >= PAGE_SIZE ? 1 : 0);
    } else {
      const data = unwrapData(await retryOnRateLimit(() => listMiaoshouPublicItems({ pageNo: pageNo.value, pageSize: PAGE_SIZE, filter: { tabPaneName: 'noClaimed' } })));
      rows.value = data?.detailList ?? data?.list ?? data?.records ?? data?.items ?? [];
      total.value = Number(data?.total ?? data?.totalCount ?? rows.value.length);
    }
    listCache.set(cacheKey, { rows: rows.value, total: total.value });
  } catch (error) {
    // 有缓存铺底时静默失败：列表还在，用户不会看到空屏 + 报错弹两次
    if (!cached) toastError(error, '获取妙手采集箱失败');
  }
  finally { loading.value = false; refreshing.value = false; }
}

function switchSource() {
  pageNo.value = 1;
  rememberSource();
  emit('source-changed');
  void loadItems();
}

/**
 * 跟随正在编辑的商品切来源：从「商品处理」页点 1688 商品进来时直接停在 1688 库，
 * 看妙手商品时不会停在 1688 库导致左侧高亮不到。
 * 这里只切列表、不发 source-changed，否则会把刚打开的商品清掉。
 */
watch(
  () => props.activeKey,
  (key) => {
    const next: ListSource | null = !key ? null : key.startsWith('ali-') ? 'ali1688' : source.value === 'ali1688' ? 'fullBox' : null;
    if (!next || next === source.value) return;
    source.value = next;
    rememberSource();
    pageNo.value = 1;
    void loadItems();
  },
);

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
        <h3>{{ source === 'ali1688' ? '1688 采集库' : source === 'fullBox' ? '全托采集箱' : '公共箱 · 未认领' }}</h3>
        <el-radio-group v-model="source" size="small" @change="switchSource">
          <el-radio-button value="ali1688">1688</el-radio-button>
          <el-radio-button value="fullBox">全托箱</el-radio-button>
          <el-radio-button value="noClaimed">公共箱</el-radio-button>
        </el-radio-group>
      </div>
      <div class="list-tools">
        <el-input v-model="keyword" size="small" placeholder="按标题或 ID 过滤" clearable />
        <el-button size="small" :loading="loading || refreshing" @click="loadItems">刷新</el-button>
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
        <el-image v-if="displayThumb(row)" :src="displayThumb(row)" fit="cover" />
        <div v-else class="row-placeholder">无图</div>
        <div class="row-main">
          <div class="row-title">{{ row.title || `商品 ${displayId(row)}` }}</div>
          <div class="row-meta">{{ metaText(row) }}</div>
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
      <el-empty
        v-if="!visibleRows.length && !loading"
        :description="source === 'ali1688' ? '1688 采集库还是空的，先用插件或选品页采集' : source === 'fullBox' ? '全托采集箱暂无商品' : '公共箱没有未认领商品'"
        :image-size="70"
      />
    </el-scrollbar>
    <div class="list-foot">
      <el-pagination v-model:current-page="pageNo" small layout="prev, pager, next" :total="total" :page-size="PAGE_SIZE" @current-change="loadItems" />
    </div>
  </section>
</template>

<style scoped>
.pw-list{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.list-head{padding:12px;border-bottom:1px solid var(--el-border-color-lighter);display:flex;flex-direction:column;gap:8px}
.list-title{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;row-gap:6px}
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
