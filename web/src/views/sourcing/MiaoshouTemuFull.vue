<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { getMiaoshouConnection, listMiaoshouShops } from '@/api/sourcing';
import AiTemplatePanel from './miaoshou/AiTemplatePanel.vue';
import ProductWorkbench from './miaoshou/ProductWorkbench.vue';
import WriteRecordsPanel from './miaoshou/WriteRecordsPanel.vue';
import {
  activateTemplate,
  cacheTemplates,
  createTemplate,
  fetchTemplates,
  loadSettings,
  pushTemplates,
  readCachedActiveId,
  readCachedTemplates,
  saveSettings,
} from './miaoshou/templateStore';
import type { TemuTemplate, WriteRecord } from './miaoshou/types';

const view = ref<'work' | 'template' | 'records'>('work');
const configured = ref(false);
const shops = ref<Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>>([]);
const shopId = ref<number>();
const aiConfigId = ref<number>();
const imageAiConfigId = ref<number>();
/** 先渲染本地缓存，接口回来后再覆盖，避免首屏空模板。 */
const templates = ref<TemuTemplate[]>(readCachedTemplates());
const activeTemplateId = ref(readCachedActiveId() || templates.value[0]?.id || '');
const templateSyncing = ref(false);
const recordsTicket = ref(0);
const recordDetail = ref<WriteRecord | null>(null);
const recordVisible = ref(false);
const workRef = ref<InstanceType<typeof ProductWorkbench> | null>(null);

const activeTemplate = computed(() => templates.value.find((item) => item.id === activeTemplateId.value) ?? templates.value[0] ?? null);
const navItems = [
  { key: 'work', label: '商品处理', hint: '采集 → AI 转换 → 写入' },
  { key: 'template', label: 'AI 模板', hint: '类目 / 价格 / 提示词' },
  { key: 'records', label: '写入记录', hint: '状态与重写' },
] as const;

function resultData(response: any): any { return response?.data?.data ?? response?.data ?? response; }

async function loadShops() {
  try {
    const data = resultData(await listMiaoshouShops());
    shops.value = data?.shopList ?? [];
    if (!shopId.value && shops.value.length === 1) shopId.value = shops.value[0].shopId;
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error({ message: message || '获取妙手店铺失败', grouping: true });
  }
}

/** 模板编辑很密集（改个价格系数就触发），落库做 600ms 防抖，只提交最后一次。 */
let saveTimer: number | undefined;
function persistTemplates() {
  cacheTemplates(templates.value, activeTemplateId.value);
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void flushTemplates();
  }, 600);
}

async function flushTemplates() {
  templateSyncing.value = true;
  try {
    await pushTemplates(templates.value, activeTemplateId.value);
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error({ message: message || '模板保存到服务端失败，改动已暂存在本机', grouping: true });
  } finally {
    templateSyncing.value = false;
  }
}

function createBlankTemplate() {
  const template = createTemplate(`模板 ${templates.value.length + 1}`);
  templates.value = [...templates.value, template];
  activeTemplateId.value = template.id;
  persistTemplates();
  view.value = 'template';
  ElMessage.success('已新建模板，在左侧绑定妙手类目');
}

function removeTemplate(id: string) {
  templates.value = templates.value.filter((item) => item.id !== id);
  if (activeTemplateId.value === id) activeTemplateId.value = templates.value[0]?.id ?? '';
  persistTemplates();
}

function onWrote(record: WriteRecord) {
  recordsTicket.value += 1;
  if (record.status === 'failed') view.value = 'records';
}

function viewRecord(record: WriteRecord) {
  recordDetail.value = record;
  recordVisible.value = true;
}

function publishText(record: WriteRecord) {
  if (record.publishStatus === 'published') return '已发布到店铺后台（待 Temu 审核）';
  if (record.publishStatus === 'failed') return `发布失败：${record.publishMessage || '未知原因'}`;
  return '仅写入采集箱，未发布';
}

async function rewriteRecord(record: WriteRecord) {
  if (!record.payload) { ElMessage.warning('这条记录没有保存商品数据，无法重写'); return; }
  view.value = 'work';
  await nextTick();
  workRef.value?.loadFromPayload(record.payload as Record<string, any>);
  ElMessage.success('已载入该商品数据，核对后可直接写入');
}

/** 服务端模板回灌期间不要把刚拉下来的数据再写回去。 */
let hydrating = false;

watch([aiConfigId, imageAiConfigId, shopId], () => {
  saveSettings({ aiConfigId: aiConfigId.value, imageAiConfigId: imageAiConfigId.value, shopId: shopId.value });
});
watch(templates, () => { if (!hydrating) persistTemplates(); }, { deep: true });
watch(activeTemplateId, (value) => {
  if (!value || hydrating) return;
  cacheTemplates(templates.value, value);
  void activateTemplate(value).catch(() => { /* 服务端切换失败不影响本机继续用 */ });
});

async function loadTemplatesFromServer() {
  hydrating = true;
  try {
    const { templates: list, activeId } = await fetchTemplates();
    templates.value = list;
    activeTemplateId.value = activeId || list[0]?.id || '';
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error({ message: message || '读取服务端模板失败，先用本机缓存继续', grouping: true });
  } finally {
    // 等 watch 触发完这一轮的深度比较再解除，避免把刚拉下来的数据又写回去
    window.setTimeout(() => { hydrating = false; }, 0);
  }
}

onMounted(async () => {
  const settings = loadSettings();
  aiConfigId.value = settings.aiConfigId;
  imageAiConfigId.value = settings.imageAiConfigId;
  shopId.value = settings.shopId;
  await loadTemplatesFromServer();
  try {
    configured.value = Boolean((await getMiaoshouConnection()).configured);
    if (configured.value) await loadShops();
  } catch { configured.value = false; }
});
</script>

<template>
  <div class="shell">
    <aside class="side">
      <div class="brand">
        <div class="brand-title">Temu 一键上架</div>
        <div class="brand-sub">妙手版 · 采集 → AI → 写入</div>
      </div>
      <nav class="nav">
        <button
          v-for="item in navItems"
          :key="item.key"
          class="nav-item"
          :class="{ active: view === item.key }"
          @click="view = item.key as any"
        >
          <span class="nav-label">{{ item.label }}</span>
          <span class="nav-hint">{{ item.hint }}</span>
        </button>
      </nav>
      <div class="side-foot">
        <div class="side-field">
          <label>内容创作 AI 配置</label>
          <el-input-number v-model="aiConfigId" :min="1" :controls="false" size="small" placeholder="配置 ID" />
        </div>
        <div class="side-field">
          <label>图片生成 AI 配置</label>
          <el-input-number v-model="imageAiConfigId" :min="1" :controls="false" size="small" placeholder="配置 ID" />
        </div>
        <div class="side-field">
          <label>写入店铺</label>
          <el-select v-model="shopId" size="small" filterable placeholder="选择 Temu 全托店铺">
            <el-option
              v-for="shop in shops"
              :key="shop.shopId"
              :value="shop.shopId"
              :label="`${shop.platformShopName || shop.shopNick || '妙手店铺'}（${shop.shopId}）`"
            />
          </el-select>
        </div>
        <div class="status" :class="{ off: !configured }">
          {{ configured ? '妙手 API 已连接' : '妙手 API 未配置' }}
          <span v-if="templateSyncing" class="syncing">· 模板同步中</span>
        </div>
      </div>
    </aside>

    <main class="main">
      <el-alert
        v-if="!configured"
        type="warning"
        :closable="false"
        title="妙手 API 未配置"
        description="在 server/.env 配置 MIAOSHOU_APP_KEY 与 MIAOSHOU_APP_SECRET 后重启后端。"
      />
      <AiTemplatePanel
        v-else-if="view === 'template'"
        :templates="templates"
        :active-id="activeTemplateId"
        @update:active-id="activeTemplateId = $event"
        @change="persistTemplates"
        @create="createBlankTemplate"
        @remove="removeTemplate"
      />
      <WriteRecordsPanel
        v-else-if="view === 'records'"
        :key="recordsTicket"
        @view="viewRecord"
        @rewrite="rewriteRecord"
      />
      <ProductWorkbench
        v-else
        ref="workRef"
        :shop-id="shopId"
        :shops="shops"
        :ai-config-id="aiConfigId"
        :image-ai-config-id="imageAiConfigId"
        :template="activeTemplate"
        @wrote="onWrote"
      />
    </main>

    <el-dialog v-model="recordVisible" title="写入记录详情" width="760px" append-to-body>
      <div v-if="recordDetail" class="record-detail">
        <div class="record-row"><span>商品</span><b>{{ recordDetail.title }}</b></div>
        <div class="record-row"><span>状态</span><b>{{ recordDetail.status === 'success' ? '已写入' : '写入失败' }}</b></div>
        <div class="record-row"><span>发布</span><b :class="{ bad: recordDetail.publishStatus === 'failed' }">{{ publishText(recordDetail) }}</b></div>
        <div v-if="recordDetail.detailId" class="record-row"><span>采集箱明细 ID</span><b>{{ recordDetail.detailId }}</b></div>
        <div class="record-row"><span>写入目标</span><b>{{ recordDetail.target }}</b></div>
        <div class="record-row"><span>类目</span><b>{{ recordDetail.cid || '—' }}</b></div>
        <div class="record-row"><span>图片</span><b>生成 {{ recordDetail.generatedImages }} / 采集 {{ recordDetail.collectedImages }}</b></div>
        <div v-if="recordDetail.message" class="record-row"><span>失败原因</span><b class="bad">{{ recordDetail.message }}</b></div>
        <pre v-if="recordDetail.payload" class="json">{{ JSON.stringify(recordDetail.payload, null, 2) }}</pre>
      </div>
      <template #footer>
        <el-button v-if="recordDetail?.payload" type="primary" @click="recordVisible = false; rewriteRecord(recordDetail!)">重写到工作台</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.shell{display:grid;grid-template-columns:196px minmax(0,1fr);gap:16px;height:calc(100vh - 120px);min-height:560px}
.side{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:12px;display:flex;flex-direction:column;overflow:hidden}
.brand{padding:14px 14px 12px;border-bottom:1px solid var(--el-border-color-lighter)}
.brand-title{font-size:14px;font-weight:700}
.brand-sub{font-size:11px;color:var(--el-text-color-secondary);margin-top:4px}
.nav{display:flex;flex-direction:column;padding:10px;gap:4px}
.nav-item{border:none;background:transparent;text-align:left;padding:10px 12px;border-radius:8px;cursor:pointer;display:flex;flex-direction:column;gap:2px}
.nav-item:hover{background:var(--el-fill-color-light)}
.nav-item.active{background:var(--el-color-primary-light-9);box-shadow:inset 2px 0 0 var(--el-color-primary)}
.nav-label{font-size:13px;font-weight:600;color:var(--el-text-color-primary)}
.nav-hint{font-size:11px;color:var(--el-text-color-secondary)}
.side-foot{margin-top:auto;padding:12px;border-top:1px solid var(--el-border-color-lighter);display:flex;flex-direction:column;gap:10px}
.side-field{display:flex;flex-direction:column;gap:4px}
.side-field label{font-size:11px;color:var(--el-text-color-secondary)}
.status{font-size:11px;color:var(--el-color-success)}
.status.off{color:var(--el-color-warning)}
.syncing{color:var(--el-text-color-secondary)}
.main{min-width:0;min-height:0;display:flex;flex-direction:column;gap:12px;overflow:hidden}
.record-detail{display:flex;flex-direction:column;gap:8px}
.record-row{display:flex;justify-content:space-between;gap:12px;font-size:13px}
.record-row span{color:var(--el-text-color-secondary);flex:none}
.record-row b{text-align:right;font-weight:500}
.record-row b.bad{color:var(--el-color-danger)}
.json{max-height:320px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:10px;border-radius:8px;margin:6px 0 0}
@media(max-width:1200px){.shell{grid-template-columns:1fr;height:auto}.side{flex-direction:row;align-items:center}.nav{flex-direction:row}.side-foot{margin:0;border:none;flex-direction:row}}
</style>
