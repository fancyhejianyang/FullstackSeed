<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { getMiaoshouConnection, getMiaoshouQueue, listMiaoshouShops, type MiaoshouFullItem, type MiaoshouQueueSnapshot } from '@/api/sourcing';
import { getAiFeatureConfigs, type AiFeatureConfig } from '@/api/aiFeatureConfig';
import AiTemplatePanel from './miaoshou/AiTemplatePanel.vue';
import AutomationDrawer from './miaoshou/AutomationDrawer.vue';
import ImageBuild from './miaoshou/ImageBuild.vue';
import ProductTable from './miaoshou/ProductTable.vue';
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
  type WorkbenchSettings,
} from './miaoshou/templateStore';
import type { TemuTemplate, WorkRow, WriteRecord } from './miaoshou/types';

type ViewKey = 'table' | 'image' | 'template' | 'records' | 'editor';

const view = ref<ViewKey>('table');
const configured = ref(false);
const shops = ref<Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>>([]);
const aiConfigId = ref<number>();
const imageAiConfigId = ref<number>();
const settings = ref<WorkbenchSettings>(loadSettings());
const settingsVisible = ref(false);
/** 可选的 AI 功能配置：内容创作与图片生成分开拉，下拉里直接选，不用记 ID。 */
const contentConfigs = ref<AiFeatureConfig[]>([]);
const imageConfigs = ref<AiFeatureConfig[]>([]);
const configLoading = ref(false);
const noticeVisible = ref(true);
const templates = ref<TemuTemplate[]>(readCachedTemplates());
const activeTemplateId = ref(readCachedActiveId() || templates.value[0]?.id || '');
const templateSyncing = ref(false);
const recordsTicket = ref(0);
const recordDetail = ref<WriteRecord | null>(null);
const recordVisible = ref(false);
const editorRow = ref<MiaoshouFullItem | WorkRow | null>(null);
const workRef = ref<InstanceType<typeof ProductWorkbench> | null>(null);
const tableRef = ref<InstanceType<typeof ProductTable> | null>(null);

const shopId = computed(() => settings.value.shopId);
const activeTemplate = computed(() => templates.value.find((item) => item.id === activeTemplateId.value) ?? templates.value[0] ?? null);
const activeShop = computed(() => shops.value.find((shop) => Number(shop.shopId) === Number(shopId.value)) ?? null);
const shopLabel = computed(() => activeShop.value?.platformShopName || activeShop.value?.shopNick || '未选择店铺');
const navItems = [
  { key: 'table', label: '商品处理', hint: '采集 → AI → 写入' },
  { key: 'image', label: '以图建品', hint: '上传图片直接生成' },
  { key: 'template', label: '智能模板', hint: '类目 / 价格 / 提示词' },
  { key: 'records', label: '写入记录', hint: '状态与重写' },
  { key: 'settings', label: '系统设置', hint: 'AI 配置 / 自动化' },
] as const;

function resultData(response: any): any { return response?.data?.data ?? response?.data ?? response; }

/** 子组件（商品处理台）改设置项：合并后由 settings 的 watch 统一落库 */
function patchSettings(patch: Partial<WorkbenchSettings>) {
  settings.value = { ...settings.value, ...patch };
}

function navTo(key: string) {
  if (key === 'settings') { settingsVisible.value = true; return; }
  view.value = key as ViewKey;
}

function navActive(key: string): boolean {
  if (key === 'table') return view.value === 'table' || view.value === 'editor';
  return view.value === key;
}

async function loadShops() {
  try {
    const data = resultData(await listMiaoshouShops());
    shops.value = data?.shopList ?? [];
    if (!settings.value.shopId && shops.value.length === 1) settings.value = { ...settings.value, shopId: shops.value[0].shopId };
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error({ message: message || '获取妙手店铺失败', grouping: true });
  }
}

/**
 * 妙手写入排队：多人共用一套凭证时服务端是全局串行的，
 * 不显示排队状态用户就会以为卡死，反复点反而把队列越排越长。
 */
const queue = ref<MiaoshouQueueSnapshot | null>(null);
let queueTimer: number | undefined;

async function pollQueue() {
  if (!configured.value) { queue.value = null; return; }
  // 页面切到后台时不查，省掉无意义的请求；回来时下一轮自然补上
  if (document.hidden) return;
  try {
    queue.value = await getMiaoshouQueue();
  } catch {
    // 查不到就保持上一次的值，不影响任何业务动作
  }
}

const queueText = computed(() => {
  const snapshot = queue.value;
  if (!snapshot?.intervalMs) return '';
  if (!snapshot.queueAhead) return '妙手队列空闲';
  const seconds = Math.max(1, Math.round(snapshot.waitMs / 1000));
  return `妙手排队 ${snapshot.queueAhead} 个 · 约 ${seconds} 秒`;
});

onMounted(() => {
  void pollQueue();
  queueTimer = window.setInterval(() => void pollQueue(), 5000);
});

onUnmounted(() => {
  if (queueTimer) window.clearInterval(queueTimer);
});

/** 模板编辑很密集，落库做 600ms 防抖，只提交最后一次。 */
let saveTimer: number | undefined;
function persistTemplates() {
  cacheTemplates(templates.value, activeTemplateId.value);
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { void flushTemplates(); }, 600);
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

function createBlankTemplate(group = '通用模板') {
  const template = createTemplate(`模板 ${templates.value.length + 1}`);
  template.groupName = group;
  templates.value = [...templates.value, template];
  activeTemplateId.value = template.id;
  persistTemplates();
  view.value = 'template';
  ElMessage.success(`已在「${group}」新建模板，先绑定类目`);
}

function removeTemplate(id: string) {
  templates.value = templates.value.filter((item) => item.id !== id);
  if (activeTemplateId.value === id) activeTemplateId.value = templates.value[0]?.id ?? '';
  persistTemplates();
}

function onWrote() {
  recordsTicket.value += 1;
}

function openEditor(row: WorkRow) {
  // 妙手行与 1688 行都进同一个编辑页：1688 商品也需要在这里核对 AI 属性并人工填价
  editorRow.value = row;
  view.value = 'editor';
}

function backToList() {
  view.value = 'table';
  editorRow.value = null;
  void nextTick(() => tableRef.value?.loadItems());
}

/** 拉取可选配置：内容创作与图片生成各取一份，停用的也留着但要标出来。 */
async function loadAiConfigs() {
  configLoading.value = true;
  try {
    const [content, image] = await Promise.all([
      getAiFeatureConfigs({ featureType: 'contentCreation', page: 1, pageSize: 100 }),
      getAiFeatureConfigs({ featureType: 'imageGeneration', page: 1, pageSize: 100 }),
    ]);
    contentConfigs.value = content?.list ?? [];
    imageConfigs.value = image?.list ?? [];
  } catch {
    /* 拦截器已经弹过错误，这里保留旧值 */
  } finally {
    configLoading.value = false;
  }
  seedDefaultAiConfigs();
  warnStaleConfig();
}

/**
 * 本地还没存过配置时先挑一个能用的，避免「后台已经建好配置、工作台却一直显示未配置」。
 * 图片生成优先挑支持参考图的，补图/换背景才不会到用的时候才失败；用户随时可在系统设置里改。
 */
function seedDefaultAiConfigs() {
  const next: WorkbenchSettings = { ...settings.value };
  if (!next.aiConfigId) {
    const hit = contentConfigs.value.find((item) => item.isEnabled);
    if (hit) next.aiConfigId = Number(hit.id);
  }
  if (!next.imageAiConfigId) {
    const usable = imageConfigs.value.filter((item) => item.isEnabled);
    const hit = usable.find((item) => item.supportsImageToImage) ?? usable[0];
    if (hit) next.imageAiConfigId = Number(hit.id);
  }
  if (next.aiConfigId !== settings.value.aiConfigId || next.imageAiConfigId !== settings.value.imageAiConfigId) {
    saveWorkbenchSettings(next);
  }
}

/** 本地存着的配置 ID 可能已被删掉或停用，明确提示而不是让下拉显示空白。 */
function warnStaleConfig() {
  const checks: Array<[string, number | undefined, AiFeatureConfig[]]> = [
    ['内容创作', settings.value.aiConfigId, contentConfigs.value],
    ['图片生成', settings.value.imageAiConfigId, imageConfigs.value],
  ];
  for (const [label, id, list] of checks) {
    if (!id) continue;
    const hit = list.find((item) => Number(item.id) === Number(id));
    if (!hit) {
      ElMessage.warning({ message: `已保存的${label} AI 配置（ID ${id}）不存在，请重新选择`, grouping: true });
    } else if (!hit.isEnabled) {
      ElMessage.warning({ message: `${label} AI 配置「${hit.name}」已停用，请换一个`, grouping: true });
    }
  }
}

function saveWorkbenchSettings(next: WorkbenchSettings) {
  settings.value = next;
  saveSettings(next);
  aiConfigId.value = next.aiConfigId;
  imageAiConfigId.value = next.imageAiConfigId;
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
  editorRow.value = null;
  view.value = 'editor';
  await nextTick();
  workRef.value?.loadFromPayload(record.payload as Record<string, any>);
  ElMessage.success('已载入该商品数据，核对后可直接写入');
}

/** 服务端模板回灌期间不要把刚拉下来的数据再写回去。 */
let hydrating = false;

watch(settings, (value) => {
  saveSettings(value);
  aiConfigId.value = value.aiConfigId;
  imageAiConfigId.value = value.imageAiConfigId;
}, { deep: true });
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
    window.setTimeout(() => { hydrating = false; }, 0);
  }
}

onMounted(async () => {
  aiConfigId.value = settings.value.aiConfigId;
  imageAiConfigId.value = settings.value.imageAiConfigId;
  void loadAiConfigs();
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
        <div class="brand-title">Temu 上架工作台</div>
        <div class="brand-sub">妙手版 · 采集 → AI → 写入</div>
      </div>
      <nav class="nav">
        <button
          v-for="item in navItems"
          :key="item.key"
          class="nav-item"
          :class="{ active: navActive(item.key) }"
          @click="navTo(item.key)"
        >
          <span class="nav-label">{{ item.label }}</span>
          <span class="nav-hint">{{ item.hint }}</span>
        </button>
      </nav>
      <div class="side-foot">
        <div class="side-field">
          <label>生成模板</label>
          <el-select
            :model-value="activeTemplateId"
            size="small"
            filterable
            placeholder="选择生成模板"
            @update:model-value="(value: any) => { if (value) activeTemplateId = value }"
          >
            <el-option
              v-for="tpl in templates"
              :key="tpl.id"
              :value="tpl.id"
              :label="tpl.name"
            >
              <span class="opt-name">{{ tpl.name }}<span class="opt-model">{{ tpl.categoryPath || '未绑定类目' }}</span></span>
            </el-option>
          </el-select>
          <p v-if="!templates.length" class="side-tip">
            暂无模板，去「智能模板」新建
          </p>
        </div>
        <div class="side-field">
          <label>内容创作 AI 配置</label>
          <el-select
            :model-value="settings.aiConfigId"
            size="small"
            filterable
            clearable
            :loading="configLoading"
            placeholder="选择内容创作配置"
            @update:model-value="(value: any) => settings = { ...settings, aiConfigId: value ?? undefined }"
          >
            <el-option
              v-for="cfg in contentConfigs"
              :key="cfg.id"
              :value="cfg.id"
              :label="`${cfg.name} · ${cfg.model || '未选模型'}`"
              :disabled="!cfg.isEnabled"
            >
              <span class="opt-name">{{ cfg.name }}<span class="opt-model">{{ cfg.model || '未选模型' }}</span></span>
              <span v-if="!cfg.isEnabled" class="opt-off">已停用</span>
            </el-option>
          </el-select>
          <p v-if="!configLoading && !contentConfigs.length" class="side-tip">
            暂无内容创作配置，去「AI 功能配置」新建
          </p>
        </div>
        <div class="side-field">
          <label>图片生成 AI 配置</label>
          <el-select
            :model-value="settings.imageAiConfigId"
            size="small"
            filterable
            clearable
            :loading="configLoading"
            placeholder="选择图片生成配置"
            @update:model-value="(value: any) => settings = { ...settings, imageAiConfigId: value ?? undefined }"
          >
            <el-option
              v-for="cfg in imageConfigs"
              :key="cfg.id"
              :value="cfg.id"
              :label="`${cfg.name} · ${cfg.model || '未选模型'}`"
              :disabled="!cfg.isEnabled"
            >
              <span class="opt-name">{{ cfg.name }}<span class="opt-model">{{ cfg.model || '未选模型' }}</span></span>
              <span v-if="!cfg.isEnabled" class="opt-off">已停用</span>
            </el-option>
          </el-select>
          <p v-if="!configLoading && !imageConfigs.length" class="side-tip">
            暂无图片生成配置，补图/生图会不可用
          </p>
        </div>
        <div class="side-field">
          <label>写入店铺</label>
          <el-select
            :model-value="settings.shopId"
            size="small"
            filterable
            placeholder="选择妙手店铺"
            @update:model-value="(value: any) => settings = { ...settings, shopId: value }"
          >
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

      <div v-if="noticeVisible" class="notice">
        <span class="notice-tag">提示</span>
        <span class="notice-text">商品处理台支持批量 AI 转换、批量补图与批量写入；处理中可随时取消，已完成的结果只在当前页面有效（刷新需重新生成）。</span>
        <el-button text size="small" @click="noticeVisible = false">收起</el-button>
      </div>

      <div class="status-bar">
        <span class="dot" :class="{ off: !configured }" />
        <span>妙手 Temu {{ settings.publishMode || '全托' }}{{ shopLabel }}</span>
        <span class="sep">·</span>
        <span>模板：{{ activeTemplate?.name || '未选择' }}</span>
        <span class="sep">·</span>
        <span :class="{ warn: !settings.aiConfigId }">内容 AI：{{ settings.aiConfigId ? `#${settings.aiConfigId}` : '未配置' }}</span>
        <span class="sep">·</span>
        <span :class="{ warn: !settings.imageAiConfigId }">图片 AI：{{ settings.imageAiConfigId ? `#${settings.imageAiConfigId}` : '未配置' }}</span>
        <template v-if="queueText">
          <span class="sep">·</span>
          <span :class="{ busy: !!queue?.queueAhead }" :title="queue?.queueAhead ? '妙手接口按账号串行排队，写入需要等前面的请求完成' : '当前没有排队的写入请求'">{{ queueText }}</span>
        </template>
        <el-button text size="small" type="primary" class="status-action" @click="settingsVisible = true">上架与自动化设置</el-button>
      </div>

      <AiTemplatePanel
        v-if="view === 'template'"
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
        v-else-if="view === 'editor'"
        ref="workRef"
        :shop-id="shopId"
        :shops="shops"
        :ai-config-id="settings.aiConfigId"
        :image-ai-config-id="settings.imageAiConfigId"
        :template="activeTemplate"
        :templates="templates"
        :settings="settings"
        :focus-row="editorRow"
        @wrote="onWrote"
        @back="backToList"
      />
      <ImageBuild
        v-else-if="view === 'image'"
        :shop-id="shopId"
        :shops="shops"
        :ai-config-id="settings.aiConfigId"
        :template="activeTemplate"
        :settings="settings"
        @wrote="onWrote"
        @records="view = 'records'"
      />
      <ProductTable
        v-else
        ref="tableRef"
        :shop-id="shopId"
        :shops="shops"
        :ai-config-id="settings.aiConfigId"
        :image-ai-config-id="settings.imageAiConfigId"
        :template="activeTemplate"
        :templates="templates"
        :settings="settings"
        @wrote="onWrote"
        @edit="openEditor"
        @settings="settingsVisible = true"
        @patch-settings="patchSettings"
        @templates-changed="loadTemplatesFromServer"
        @records="view = 'records'"
      />
    </main>

    <AutomationDrawer
      v-model="settingsVisible"
      :settings="settings"
      :shops="shops"
      :ai-config-id="settings.aiConfigId"
      :image-ai-config-id="settings.imageAiConfigId"
      @save="saveWorkbenchSettings"
      @records="settingsVisible = false; view = 'records'"
    />

    <el-dialog v-model="recordVisible" title="写入记录详情" width="760px" append-to-body>
      <div v-if="recordDetail" class="record-detail">
        <div class="record-row"><span>商品</span><b>{{ recordDetail.title }}</b></div>
        <div class="record-row"><span>状态</span><b>{{ recordDetail.status === 'success' ? '已写入' : '写入失败' }}</b></div>
        <div class="record-row"><span>发布</span><b :class="{ bad: recordDetail.publishStatus === 'failed' }">{{ publishText(recordDetail) }}</b></div>
        <div v-if="recordDetail.detailId" class="record-row"><span>采集箱明细 ID</span><b>{{ recordDetail.detailId }}</b></div>
        <div class="record-row"><span>写入目标</span><b>{{ recordDetail.target }}</b></div>
        <div class="record-row"><span>类目</span><b>{{ recordDetail.cid || '—' }}</b></div>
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
.side-field :deep(.el-input-number),
.side-field :deep(.el-select){width:100%}
.side-tip{font-size:11px;color:var(--el-color-warning);margin:0;line-height:1.4}
.opt-name{display:flex;align-items:center;gap:6px;min-width:0}
.opt-model{font-size:11px;color:var(--el-text-color-placeholder);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.opt-off{font-size:11px;color:var(--el-color-info);margin-left:auto;flex:none}
.status{font-size:11px;color:var(--el-color-success)}
.status.off{color:var(--el-color-warning)}
.syncing{color:var(--el-text-color-secondary)}
.main{min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;overflow:hidden}
.notice{display:flex;align-items:center;gap:8px;font-size:12px;background:var(--el-color-primary-light-9);border:1px solid var(--el-color-primary-light-7);border-radius:8px;padding:6px 10px}
.notice-tag{font-size:11px;background:var(--el-color-primary);color:#fff;border-radius:4px;padding:1px 6px;flex:none}
.notice-text{color:var(--el-color-primary);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.status-bar{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--el-text-color-secondary);padding:0 2px}
.status-bar .dot{width:6px;height:6px;border-radius:50%;background:var(--el-color-success);flex:none}
.status-bar .dot.off{background:var(--el-color-warning)}
.status-bar .sep{color:var(--el-border-color)}
.status-bar .warn{color:var(--el-color-warning)}
.status-bar .busy{color:var(--el-color-warning);font-weight:500}
.status-action{margin-left:auto;padding:0 4px;height:22px}
.record-detail{display:flex;flex-direction:column;gap:8px}
.record-row{display:flex;justify-content:space-between;gap:12px;font-size:13px}
.record-row span{color:var(--el-text-color-secondary);flex:none}
.record-row b{text-align:right;font-weight:500}
.record-row b.bad{color:var(--el-color-danger)}
.json{max-height:320px;overflow:auto;font-size:12px;background:var(--el-fill-color-light);padding:10px;border-radius:8px;margin:6px 0 0}
@media(max-width:1200px){.shell{grid-template-columns:1fr;height:auto}.side{flex-direction:row;align-items:center}.nav{flex-direction:row}.side-foot{margin:0;border:none;flex-direction:row}}
</style>
