<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { getAiFeatureConfigs, type AiFeatureConfig } from '@/api/aiFeatureConfig';
import { DEFAULT_SETTINGS, type WorkbenchSettings } from './templateStore';

const props = defineProps<{
  modelValue: boolean;
  settings: WorkbenchSettings;
  shops: Array<{ shopId: number; shopNick?: string; platformShopName?: string; siteName?: string; site?: string }>;
  aiConfigId?: number;
  imageAiConfigId?: number;
}>();
const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'save', value: WorkbenchSettings): void;
  (event: 'records'): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const draft = ref<WorkbenchSettings>({ ...DEFAULT_SETTINGS, ...props.settings });

/** 抽屉里也直接选配置，避免让人去别处查 ID。 */
const contentConfigs = ref<AiFeatureConfig[]>([]);
const imageConfigs = ref<AiFeatureConfig[]>([]);
const configLoading = ref(false);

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
    /* 拦截器已提示 */
  } finally {
    configLoading.value = false;
  }
}

onMounted(() => { void loadAiConfigs(); });

watch(() => props.modelValue, (open) => {
  if (open) draft.value = { ...DEFAULT_SETTINGS, ...props.settings };
});

const shop = computed(() => props.shops.find((item) => Number(item.shopId) === Number(draft.value.shopId)) ?? null);

function save() {
  emit('save', { ...draft.value });
  ElMessage.success('设置已保存，对之后加入队列的商品生效');
  visible.value = false;
}

function patch<K extends keyof WorkbenchSettings>(key: K, value: WorkbenchSettings[K]) {
  draft.value = { ...draft.value, [key]: value };
}
</script>

<template>
  <el-drawer v-model="visible" title="上架与自动化设置" size="420px" append-to-body>
    <div class="drawer-body">
      <section class="block">
        <h4>发布目标</h4>
        <div class="row">
          <label>发布平台</label>
          <el-select :model-value="draft.publishPlatform" size="small" @update:model-value="(value: any) => patch('publishPlatform', value)">
            <el-option label="Temu（妙手 pddkj 站点）" value="Temu" />
          </el-select>
        </div>
        <div class="row">
          <label>发布模式</label>
          <el-select :model-value="draft.publishMode" size="small" @update:model-value="(value: any) => patch('publishMode', value)">
            <el-option label="Temu 全托" value="全托" />
            <el-option label="Temu 半托" value="半托" />
          </el-select>
        </div>
        <div class="row">
          <label>目标店铺</label>
          <div class="inline">
            <el-select :model-value="draft.shopId" size="small" filterable placeholder="选择妙手店铺" @update:model-value="(value: any) => patch('shopId', value)">
              <el-option
                v-for="item in shops"
                :key="item.shopId"
                :value="item.shopId"
                :label="`${item.platformShopName || item.shopNick || '妙手店铺'}（${item.shopId}）`"
              />
            </el-select>
            <el-tooltip content="店铺列表来自妙手实时接口，重新进入页面即同步" placement="top">
              <el-button size="small" text type="primary">同步</el-button>
            </el-tooltip>
          </div>
        </div>
        <div class="row">
          <label>写入位置</label>
          <el-radio-group :model-value="draft.writeTarget" size="small" @update:model-value="(value: any) => patch('writeTarget', value)">
            <el-radio value="draft">妙手未发布<em>（推荐）</em></el-radio>
            <el-radio value="publish">直接发布到店铺</el-radio>
          </el-radio-group>
        </div>
        <p class="tip">写入未发布只把商品放进妙手全托采集箱，核对无误后再去妙手后台批量发布；直接发布会走妙手发布任务，失败原因可在写入记录里看到。</p>
        <p v-if="shop" class="tip">当前店铺：{{ shop.platformShopName || shop.shopNick }} · 站点 {{ shop.site || 'PDDKJ' }} · 发布模式 {{ draft.publishMode }}</p>
      </section>

      <section class="block">
        <h4>生成设置</h4>
        <div class="row">
          <label>题图数</label>
          <el-select :model-value="draft.imageCount" size="small" @update:model-value="(value: any) => patch('imageCount', value)">
            <el-option v-for="count in [3, 4, 5, 6, 7, 8, 9, 10]" :key="count" :label="`${count} 张`" :value="count" />
          </el-select>
        </div>
        <div class="row">
          <label>SKU 图</label>
          <el-switch :model-value="draft.skuImageEnabled" size="small" @update:model-value="(value: any) => patch('skuImageEnabled', Boolean(value))" />
          <span class="state">{{ draft.skuImageEnabled ? '已开启（每个 SKU 单独生成）' : '已关闭（共用主图）' }}</span>
        </div>
        <p class="tip">题图数决定"图片不足"的判断口径：选中的商品少于这个数，顶部补图按钮会算出缺几张。</p>
      </section>

      <section class="block">
        <h4>自动化设置</h4>
        <div class="row">
          <label>标题字符</label>
          <div class="inline">
            <el-input-number
              :model-value="draft.titleLength?.[0] ?? 56"
              :min="10"
              :max="200"
              size="small"
              controls-position="right"
              @update:model-value="(value: any) => patch('titleLength', [Number(value) || 56, draft.titleLength?.[1] ?? 85])"
            />
            <span class="dash">—</span>
            <el-input-number
              :model-value="draft.titleLength?.[1] ?? 85"
              :min="10"
              :max="200"
              size="small"
              controls-position="right"
              @update:model-value="(value: any) => patch('titleLength', [draft.titleLength?.[0] ?? 56, Number(value) || 85])"
            />
          </div>
        </div>
        <div class="row">
          <label>官方类目属性</label>
          <el-switch :model-value="draft.useOfficialAttributes" size="small" @update:model-value="(value: any) => patch('useOfficialAttributes', Boolean(value))" />
          <span class="state">{{ draft.useOfficialAttributes ? '使用妙手官方属性枚举' : '由 AI 自由填写（易被平台驳回）' }}</span>
        </div>
        <div class="row">
          <label>采集价格</label>
          <el-switch :model-value="draft.keepCollectPrice" size="small" @update:model-value="(value: any) => patch('keepCollectPrice', Boolean(value))" />
          <span class="state">{{ draft.keepCollectPrice ? '沿用采集价，模板公式再覆盖' : '只用模板价格' }}</span>
        </div>
        <div class="row">
          <label>自动生成图片</label>
          <div class="inline">
            <el-switch :model-value="draft.autoGenerateImage" size="small" @update:model-value="(value: any) => patch('autoGenerateImage', Boolean(value))" />
            <el-select
              v-model="draft.imageAiConfigId"
              size="small"
              filterable
              clearable
              :loading="configLoading"
              placeholder="选择图片生成配置"
            >
              <el-option
                v-for="cfg in imageConfigs"
                :key="cfg.id"
                :value="cfg.id"
                :label="`${cfg.name} · ${cfg.model || '未选模型'}`"
                :disabled="!cfg.isEnabled"
              />
            </el-select>
          </div>
          <span class="state">{{ draft.autoGenerateImage ? 'AI 处理成功后按模板提示词逐张生图，约 1-2 分钟/张；有缺项的商品不生成' : '只做 AI 处理（生成 Temu 规格），不生成图' }}</span>
        </div>
        <div class="row">
          <label>自动匹配模板</label>
          <el-switch :model-value="draft.autoMatchTemplate !== false" size="small" @update:model-value="(value: any) => patch('autoMatchTemplate', Boolean(value))" />
          <span class="state">{{ draft.autoMatchTemplate !== false ? '按商品挑模板' : '整批共用当前模板' }}</span>
        </div>
        <div class="row">
          <label>缺模板时自动生成</label>
          <el-switch :model-value="draft.autoCreateTemplate !== false" size="small" @update:model-value="(value: any) => patch('autoCreateTemplate', Boolean(value))" />
          <span class="state">{{ draft.autoCreateTemplate !== false ? 'AI 按商品建模板（同类目只建一次）' : '只用模板库里已有的' }}</span>
        </div>
        <p class="tip">模板库覆盖不到的品类，AI 会按商品生成一套模板（类目、标题规则、生图提示词），生成后可在「智能模板」里微调；同一类目只会建一个模板。</p>
        <div class="row">
          <label>并发处理</label>
          <el-select :model-value="draft.concurrency" size="small" @update:model-value="(value: any) => patch('concurrency', Number(value))">
            <el-option label="1 个（最稳，妙手限流友好）" :value="1" />
            <el-option label="2 个（推荐）" :value="2" />
            <el-option label="3 个（易触发限流重试）" :value="3" />
          </el-select>
        </div>
        <p class="tip">AI 处理单次约 2-5 分钟（一次产出标题 / 类目 / 属性 / SKU），妙手接口按账户每秒 1 次限流，并发调高会走重试但整体不一定更快。</p>
        <p class="tip">「AI 生成套图」也按这个并发数并行出图（上限 3）：单张模型耗时 30-130 秒，串行 6 张要十几分钟，2 个并发大约省一半。</p>
      </section>

      <section class="block">
        <h4>AI 配置</h4>
        <div class="row">
          <label>内容创作</label>
          <el-select
            v-model="draft.aiConfigId"
            size="small"
            filterable
            clearable
            :loading="configLoading"
            placeholder="选择内容创作配置"
          >
            <el-option
              v-for="cfg in contentConfigs"
              :key="cfg.id"
              :value="cfg.id"
              :label="`${cfg.name} · ${cfg.model || '未选模型'}`"
              :disabled="!cfg.isEnabled"
            />
          </el-select>
          <el-button text size="small" type="primary" @click="emit('records')">查看写入记录</el-button>
        </div>
        <p class="tip">在这里选好即可，保存后会随每次任务一起提交；图片生成配置在上面「自动生成图片」那一行选。</p>
      </section>
    </div>

    <template #footer>
      <div class="drawer-foot">
        <el-button size="small" @click="visible = false">取消</el-button>
        <el-button size="small" type="primary" @click="save">保存设置</el-button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.drawer-body{display:flex;flex-direction:column;gap:18px;padding-bottom:12px}
.block{border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.block h4{margin:0 0 2px;font-size:13px}
.row{display:grid;grid-template-columns:88px minmax(0,1fr);gap:10px;align-items:center}
.row label{font-size:12px;color:var(--el-text-color-secondary)}
.row .el-select,.row .el-input-number{width:100%}
.row :deep(.el-radio){margin-right:10px;font-size:12px}
.row :deep(.el-radio em){font-style:normal;color:var(--el-color-success);font-size:11px}
.inline{display:flex;align-items:center;gap:6px;min-width:0}
.inline .el-select{flex:1;min-width:0}
.dash{color:var(--el-text-color-placeholder)}
.inline .el-input-number{width:74px;flex:none}
.state{grid-column:2;font-size:11px;color:var(--el-text-color-placeholder);margin-top:-4px}
.product-select{grid-column:2;width:140px}
.tip{margin:0;font-size:11px;line-height:1.6;color:var(--el-text-color-placeholder)}
.drawer-foot{display:flex;justify-content:flex-end;gap:8px}
</style>
