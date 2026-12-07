<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { listMiaoshouFullBoxItems, publishMiaoshouFullItems } from '@/api/sourcing';
import { loadRecords, removeRecord, todayStats, updateRecord } from './ledgerStore';
import { idempotencyKeyFor, releaseIdempotencyKey } from '@/utils/idempotency';
import type { WriteRecord } from './types';

const emit = defineEmits<{
  (event: 'view', record: WriteRecord): void;
  (event: 'rewrite', record: WriteRecord): void;
}>();

const records = ref<WriteRecord[]>(loadRecords());
const keyword = ref('');
const status = ref<'' | 'success' | 'failed'>('');
const range = ref<'all' | 'today' | 'week'>('all');
const collectedToday = ref(0);
const detail = ref<WriteRecord | null>(null);
const publishingId = ref('');

const stats = computed(() => {
  const base = todayStats(records.value);
  return { ...base, published: records.value.filter((record) => record.publishStatus === 'published' && record.at >= new Date(new Date().setHours(0, 0, 0, 0)).getTime()).length };
});

const filtered = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  const since = range.value === 'today'
    ? new Date(new Date().setHours(0, 0, 0, 0)).getTime()
    : range.value === 'week'
      ? Date.now() - 7 * 24 * 3600 * 1000
      : 0;
  return records.value.filter((record) => {
    if (term && !String(record.title).toLowerCase().includes(term)) return false;
    if (status.value && record.status !== status.value) return false;
    if (record.at < since) return false;
    return true;
  });
});

function formatTime(value: number) {
  const date = new Date(value);
  const pad = (input: number) => String(input).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function statusLabel(value: WriteRecord['status']) {
  return value === 'success' ? '待确认' : '失败';
}

function publishLabel(record: WriteRecord) {
  if (record.publishStatus === 'published') return { text: '已发布', type: 'success' as const };
  if (record.publishStatus === 'failed') return { text: '发布失败', type: 'danger' as const };
  return { text: '未发布', type: 'info' as const };
}

function canPublish(record: WriteRecord) {
  return record.status === 'success' && record.publishStatus !== 'published' && Boolean(record.detailId) && Boolean(record.shopId);
}

/** 写入成功但没发布（或发布失败）的记录，可以在这里补一次发布。 */
async function publishRecord(record: WriteRecord) {
  if (!record.detailId || !record.shopId) { ElMessage.warning('这条记录缺少采集箱明细 ID 或店铺，请到商品处理台勾选发布'); return; }
  publishingId.value = record.id;
  try {
    const publishTarget = `${record.shopId}-${record.detailId}`;
    const publishKey = idempotencyKeyFor('miaoshou-publish', publishTarget);
    const response = await publishMiaoshouFullItems({ shopIds: [record.shopId], detailIds: [record.detailId], waitMs: 24000 }, { idempotencyKey: publishKey });
    releaseIdempotencyKey('miaoshou-publish', publishTarget);
    const result = ((response as any)?.data ?? response) as { list?: Array<Record<string, any>> };
    const hit = (result.list ?? [])[0];
    if (hit?.status === 'success') {
      records.value = updateRecord(record.id, { publishStatus: 'published', publishMessage: undefined });
      ElMessage.success('已发布到店铺后台，到 Temu 卖家中心提交审核后上线');
    } else {
      const message = String(hit?.reason || '发布任务已提交，妙手后台还没回写结果，稍后再看发布记录');
      records.value = updateRecord(record.id, { publishStatus: 'failed', publishMessage: message });
      ElMessage.warning({ message, duration: 6000 });
    }
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message || '发布失败';
    records.value = updateRecord(record.id, { publishStatus: 'failed', publishMessage: message });
    ElMessage.error({ message, grouping: true });
  } finally { publishingId.value = ''; }
}

function deleteRecord(record: WriteRecord) {
  records.value = removeRecord(record.id);
}

async function loadCollectedToday() {
  try {
    const response = await listMiaoshouFullBoxItems({ pageNo: 1, pageSize: 50 });
    const payload = (response as any)?.data?.data ?? (response as any)?.data ?? response;
    const rows = payload?.detailList ?? payload?.list ?? [];
    const today = new Date().toDateString();
    collectedToday.value = (Array.isArray(rows) ? rows : []).filter((row: any) => {
      const text = String(row?.gmtCreate ?? '');
      return text && new Date(text.replace(/-/g, '/')).toDateString() === today;
    }).length;
  } catch {
    collectedToday.value = 0;
  }
}

function refresh() {
  records.value = loadRecords();
}

onMounted(() => { void loadCollectedToday(); });
defineExpose({ refresh });
</script>

<template>
  <div class="records">
    <div class="stats">
      <div class="stat"><span>今日采集</span><b>{{ collectedToday }}</b></div>
      <div class="stat"><span>今日写入</span><b>{{ stats.written }}</b></div>
      <div class="stat ok"><span>今日成功</span><b>{{ stats.success }}</b></div>
      <div class="stat ok"><span>今日发布</span><b>{{ stats.published }}</b></div>
      <div class="stat bad"><span>今日失败</span><b>{{ stats.failed }}</b></div>
      <div class="stat"><span>今日生成图</span><b>{{ stats.images }}</b></div>
    </div>

    <section class="panel">
      <header class="panel-head">
        <h3>写入记录</h3>
        <span class="hint">写入成功、待确认与失败都记在这里，共 {{ records.length }} 条</span>
      </header>
      <div class="filters">
        <el-input v-model="keyword" placeholder="搜索商品标题" clearable size="small" style="width:240px" />
        <el-select v-model="status" size="small" style="width:140px">
          <el-option label="状态全部" value="" />
          <el-option label="待确认" value="success" />
          <el-option label="失败" value="failed" />
        </el-select>
        <el-select v-model="range" size="small" style="width:140px">
          <el-option label="时间全部" value="all" />
          <el-option label="今天" value="today" />
          <el-option label="近 7 天" value="week" />
        </el-select>
        <el-button size="small" @click="refresh">刷新</el-button>
      </div>

      <el-table :data="filtered" height="520" empty-text="还没有写入记录，先在商品处理台写入一条">
        <el-table-column label="商品" min-width="280">
          <template #default="{ row }">
            <div class="product">
              <el-image v-if="row.cover" :src="row.cover" fit="cover" />
              <span class="title">{{ row.title }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="写入时间" width="120"><template #default="{ row }">{{ formatTime(row.at) }}</template></el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.status === 'success' ? 'warning' : 'danger'" size="small">{{ statusLabel(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="发布" width="100">
          <template #default="{ row }">
            <el-tooltip :disabled="!row.publishMessage" :content="row.publishMessage || ''">
              <el-tag :type="publishLabel(row).type" size="small">{{ publishLabel(row).text }}</el-tag>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column label="写入目标" width="180" prop="target" />
        <el-table-column label="图片" width="110">
          <template #default="{ row }">生成 {{ row.generatedImages }} / 采集 {{ row.collectedImages }}</template>
        </el-table-column>
        <el-table-column label="操作" width="210">
          <template #default="{ row }">
            <el-button text size="small" type="primary" @click="emit('view', row)">查看</el-button>
            <el-button text size="small" @click="emit('rewrite', row)">重写</el-button>
            <el-button v-if="canPublish(row)" text size="small" type="success" :loading="publishingId === row.id" @click="publishRecord(row)">发布</el-button>
            <el-button text size="small" type="danger" @click="deleteRecord(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<style scoped>
.records{display:flex;flex-direction:column;gap:16px;min-height:0}
.stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.stat{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:6px}
.stat span{font-size:12px;color:var(--el-text-color-secondary)}
.stat b{font-size:22px;line-height:1}
.stat.ok b{color:var(--el-color-success)}
.stat.bad b{color:var(--el-color-danger)}
.panel{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:14px;min-height:0}
.panel-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.panel-head h3{margin:0;font-size:15px}
.filters{display:flex;gap:10px;align-items:center;margin:12px 0}
.product{display:flex;align-items:center;gap:10px;min-width:0}
.product .el-image{width:42px;height:42px;border-radius:6px;flex:none;background:var(--el-fill-color-light)}
.title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
</style>
