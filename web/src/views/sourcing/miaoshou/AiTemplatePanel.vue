<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { getMiaoshouCategoryRules, getMiaoshouOriginOptions, searchMiaoshouCategories } from '@/api/sourcing';
import type { MiaoshouOriginCountry } from '@/api/sourcing';
import { PRICE_MODE_LABELS, computePrice } from './pricing';
import type { CategoryRulePayload, TemuTemplate } from './types';

const props = defineProps<{ templates: TemuTemplate[]; activeId: string }>();
const emit = defineEmits<{
  (event: 'update:activeId', value: string): void;
  (event: 'change'): void;
  (event: 'create'): void;
  (event: 'remove', id: string): void;
}>();

const tab = ref<'category' | 'image' | 'title' | 'package'>('category');
const keyword = ref('');
const searching = ref(false);
const results = ref<Array<{ cid: string; name: string; path: string }>>([]);
const rules = ref<CategoryRulePayload | null>(null);
const rulesLoading = ref(false);
const rulesError = ref('');

const active = computed(() => props.templates.find((item) => item.id === props.activeId) ?? props.templates[0] ?? null);
const requiredCount = computed(() => rules.value?.productAttributeRules.filter((rule) => rule.required).length ?? 0);
const selectedRequired = computed(() => {
  const list = rules.value?.productAttributeRules ?? [];
  return list.filter((rule) => rule.required && active.value?.selectedPids.includes(rule.pid)).length;
});
const samplePrice = computed(() => (active.value ? computePrice(118.02, active.value.pricing) : 0));

/** 产地字典：省份在妙手侧存的是地区 ID（如广东省 = 43000000000006），不能手填。 */
const originCountries = ref<MiaoshouOriginCountry[]>([]);
const originLoading = ref(false);
const selectedCountry = computed(() => originCountries.value.find((item) => item.code === active.value?.originCountry) ?? null);
const provinceOptions = computed(() => selectedCountry.value?.provinces ?? []);

async function loadOriginOptions() {
  if (originLoading.value) return;
  originLoading.value = true;
  try {
    originCountries.value = (await getMiaoshouOriginOptions()) ?? [];
  } catch (error) {
    ElMessage.warning({ message: errorText(error, '产地字典读取失败，可稍后刷新'), grouping: true });
  } finally {
    originLoading.value = false;
  }
}

/** 老模板里存的是"广东省"这类中文名，字典到了之后换成对应 ID，避免下拉显示空白。 */
function alignOrigin() {
  const current = active.value;
  if (!current || !originCountries.value.length) return;
  if (!originCountries.value.some((item) => item.code === current.originCountry)) current.originCountry = 'CN';
  const provinces = selectedCountry.value?.provinces ?? [];
  if (!provinces.length) return;
  if (provinces.some((item) => item.code === current.originProvince)) return;
  const bare = (value: string) => String(value || '').replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|省|市)/g, '').trim();
  const hit = provinces.find((item) => item.name === current.originProvince || bare(item.name) === bare(current.originProvince));
  if (hit) current.originProvince = hit.code;
}

onMounted(async () => {
  await loadOriginOptions();
  alignOrigin();
});

function touch() {
  if (active.value) active.value.updatedAt = Date.now();
  emit('change');
}

async function search() {
  const term = keyword.value.trim();
  if (!term) return;
  searching.value = true;
  try {
    const data = await searchMiaoshouCategories({ keyword: term, limit: 20 });
    results.value = data?.list ?? [];
    if (!results.value.length) ElMessage.warning('没有匹配的末级类目，换个关键词或直接填类目 ID');
  } catch (error) {
    ElMessage.error({ message: errorText(error, '类目检索失败'), grouping: true });
  } finally {
    searching.value = false;
  }
}

function errorText(error: unknown, fallback: string) {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  return error instanceof Error ? error.message : fallback;
}

function bindCategory(item: { cid: string; name: string; path: string }) {
  if (!active.value) return;
  active.value.categoryId = item.cid;
  active.value.categoryName = item.name;
  active.value.categoryPath = item.path;
  results.value = [];
  keyword.value = '';
  touch();
  ElMessage.success(`已绑定类目 ${item.name}（${item.cid}）`);
}

function togglePid(pid: number, checked: boolean) {
  if (!active.value) return;
  const set = new Set(active.value.selectedPids);
  if (checked) set.add(pid);
  else {
    set.delete(pid);
    // 取消勾选就把默认值一起清掉，避免"没选却仍按默认值写入"。
    active.value.attributeDefaults = (active.value.attributeDefaults ?? []).filter((item) => item.pid !== pid);
  }
  active.value.selectedPids = [...set];
  touch();
}

function defaultVid(pid: number) {
  return active.value?.attributeDefaults?.find((item) => item.pid === pid)?.vid;
}

function setDefaultVid(pid: number, vid: unknown) {
  if (!active.value) return;
  const rest = (active.value.attributeDefaults ?? []).filter((item) => item.pid !== pid);
  const next = Number(vid);
  if (Number.isFinite(next) && next > 0) rest.push({ pid, vid: next });
  active.value.attributeDefaults = rest;
  touch();
}

/** 必填属性一次全勾上：勾选只是让 AI 重点输出 + 允许配默认值，真正的完整性仍由必填校验兜底。 */
function selectAllRequired() {
  if (!active.value || !rules.value) return;
  const required = rules.value.productAttributeRules.filter((rule) => rule.required).map((rule) => rule.pid);
  active.value.selectedPids = [...new Set([...active.value.selectedPids, ...required])];
  touch();
}

function clearSelection() {
  if (!active.value) return;
  active.value.selectedPids = [];
  active.value.attributeDefaults = [];
  touch();
}

/**
 * 非电器商品预设：把"是否带电池=否""供电方式=无需接电使用"选上。
 * 这两项会连带豁免电池类型/数量/容量、工作电压、插头规格等必填项，
 * 摆件、笔筒这类商品基本都适用；灯具、充电类商品别点这个按钮。
 */
function presetNonElectric() {
  if (!active.value || !rules.value) return;
  const wanted: Array<[string, RegExp]> = [
    ['是否带电池', /^否$/],
    ['供电方式', /无需接电/],
  ];
  const pids = new Set(active.value.selectedPids);
  const defaults = [...(active.value.attributeDefaults ?? [])];
  let hit = 0;
  for (const [name, pattern] of wanted) {
    const rule = rules.value.productAttributeRules.find((item) => item.name === name);
    const value = rule?.values.find((item) => pattern.test(item.name));
    if (!rule || !value) continue;
    pids.add(rule.pid);
    const rest = defaults.filter((item) => item.pid !== rule.pid);
    rest.push({ pid: rule.pid, vid: value.vid });
    defaults.splice(0, defaults.length, ...rest);
    hit += 1;
  }
  active.value.selectedPids = [...pids];
  active.value.attributeDefaults = defaults;
  touch();
  ElMessage.success(hit ? `已套用非电器预设（${hit} 项），电池与电压类必填自动豁免` : '当前类目没有电池/供电相关属性');
}

async function loadRules() {
  rules.value = null;
  rulesError.value = '';
  const cid = Number(active.value?.categoryId);
  if (!cid) return;
  rulesLoading.value = true;
  try {
    const response = await getMiaoshouCategoryRules({ cid });
    const payload = (response as any)?.data?.data ?? (response as any)?.data ?? response;
    const productAttributeRules = Array.isArray(payload?.productAttributeRules) ? payload.productAttributeRules : [];
    rules.value = {
      productAttributeRules: productAttributeRules.map((rule: any) => ({
        pid: Number(rule.pid),
        name: String(rule.name ?? ''),
        required: Boolean(rule.required),
        valueType: String(rule.valueType ?? ''),
        chooseMaxNum: Number(rule.chooseMaxNum) || 1,
        values: (Array.isArray(rule.values) ? rule.values : []).map((value: any) => ({ vid: Number(value.vid), name: String(value.name ?? '') })),
      })),
      saleAttributeRules: (Array.isArray(payload?.saleAttributeRules) ? payload.saleAttributeRules : []).map((rule: any) => ({
        name: String(rule.name ?? ''),
        parentSpecId: Number(rule.parentSpecId) || 0,
        required: Boolean(rule.required),
      })),
    };
  } catch (error) {
    rulesError.value = errorText(error, '读取类目官方属性失败');
  } finally {
    rulesLoading.value = false;
  }
}

watch(() => active.value?.categoryId, () => { void loadRules(); }, { immediate: true });
watch(() => props.activeId, () => { results.value = []; keyword.value = ''; alignOrigin(); });
watch(originCountries, () => { alignOrigin(); });
</script>

<template>
  <div class="tpl">
    <section class="tpl-left">
      <header class="tpl-left-head">
        <h3>常用 Temu 类目</h3>
        <el-button text type="primary" size="small" @click="emit('create')">+ 新建模板</el-button>
      </header>
      <div class="tpl-search">
        <el-input v-model="keyword" placeholder="搜索类目名称或 ID，如 摆件 / 12140" clearable size="small" @keyup.enter="search" />
        <el-button size="small" :loading="searching" @click="search">搜索</el-button>
      </div>
      <div v-if="results.length" class="tpl-results">
        <div v-for="item in results" :key="item.cid" class="result" @click="bindCategory(item)">
          <div class="result-name">{{ item.name }}<span class="cid">{{ item.cid }}</span></div>
          <div class="result-path">{{ item.path }}</div>
        </div>
      </div>
      <el-scrollbar class="tpl-list">
        <div
          v-for="item in templates"
          :key="item.id"
          class="tpl-item"
          :class="{ active: item.id === activeId }"
          @click="emit('update:activeId', item.id)"
        >
          <div class="tpl-item-main">
            <div class="tpl-name">{{ item.name }}</div>
            <div class="tpl-meta">{{ item.categoryPath || '未绑定类目' }}</div>
          </div>
          <div class="tpl-item-side">
            <span class="cid">{{ item.categoryId || '—' }}</span>
            <el-button text size="small" @click.stop="emit('remove', item.id)">删除</el-button>
          </div>
        </div>
        <el-empty v-if="!templates.length" description="还没有类目模板" :image-size="60" />
      </el-scrollbar>
    </section>

    <section v-if="active" class="tpl-main">
      <el-tabs v-model="tab" class="tpl-tabs">
        <el-tab-pane label="常用 Temu 类目" name="category" />
        <el-tab-pane label="类目生图模板" name="image" />
        <el-tab-pane label="标题提示词模板" name="title" />
        <el-tab-pane label="包装模板" name="package" />
      </el-tabs>

      <template v-if="tab === 'category'">
        <div class="card">
          <div class="card-head">
            <el-input v-model="active.name" size="small" class="name-input" @change="touch" />
            <span class="hint">类目 ID {{ active.categoryId || '未绑定' }}</span>
          </div>
          <div class="card-grid">
            <label>单位<el-input-number v-model="active.unit" :min="1" :max="999" size="small" controls-position="right" @change="touch" /></label>
            <label>生图比例
              <el-select v-model="active.imageRatio" size="small" @change="touch">
                <el-option v-for="ratio in ['1:1', '3:4', '4:3', '16:9']" :key="ratio" :label="ratio" :value="ratio" />
              </el-select>
            </label>
            <label>默认产地
              <div class="origin">
                <el-select v-model="active.originCountry" size="small" :loading="originLoading" @change="alignOrigin(); touch()">
                  <el-option v-for="country in originCountries" :key="country.code" :label="country.name" :value="country.code" />
                </el-select>
                <el-select
                  v-model="active.originProvince"
                  size="small"
                  filterable
                  clearable
                  placeholder="省份"
                  :disabled="!provinceOptions.length"
                  @change="touch"
                >
                  <el-option v-for="province in provinceOptions" :key="province.code" :label="province.name" :value="province.code" />
                </el-select>
              </div>
            </label>
          </div>
          <div class="path">{{ active.categoryPath || '用左侧搜索绑定妙手末级类目' }}</div>
        </div>

        <div class="card">
          <div class="card-head"><h4>价格设置</h4><span class="hint">先选一种方式，只展开对应填写项</span></div>
          <el-radio-group v-model="active.pricing.mode" size="small" @change="touch">
            <el-radio-button v-for="(label, mode) in PRICE_MODE_LABELS" :key="mode" :value="mode">{{ label }}</el-radio-button>
          </el-radio-group>
          <div class="price-body">
            <template v-if="active.pricing.mode === 'fixed'">
              <label>固定价格<el-input-number v-model="active.pricing.fixedPrice" :min="0" :precision="2" size="small" @change="touch" /></label>
            </template>
            <template v-else-if="active.pricing.mode === 'range'">
              <label>最低价<el-input-number v-model="active.pricing.minPrice" :min="0" :precision="2" size="small" @change="touch" /></label>
              <label>最高价<el-input-number v-model="active.pricing.maxPrice" :min="0" :precision="2" size="small" @change="touch" /></label>
            </template>
            <template v-else-if="active.pricing.mode === 'formula'">
              <label>利润<el-input-number v-model="active.pricing.profit" :min="0" :precision="2" size="small" @change="touch" /></label>
              <label>头程<el-input-number v-model="active.pricing.headFee" :min="0" :precision="2" size="small" @change="touch" /></label>
              <label>汇率<el-input-number v-model="active.pricing.exchangeRate" :min="0" :precision="2" size="small" @change="touch" /></label>
              <label>系数<el-input-number v-model="active.pricing.coefficient" :min="0.01" :precision="2" size="small" @change="touch" /></label>
            </template>
            <div v-else class="hint">不设置价格：写入时沿用采集价，人工在妙手后台调整。</div>
          </div>
          <div class="formula">
            最终价 = （采集价 + 利润 + 头程 + 汇率）÷ 系数 ·
            例：采集价 118.02 元 → <b>{{ samplePrice }}</b> 元
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h4>产品属性</h4>
            <div class="attr-actions">
              <span class="hint">已选 {{ active.selectedPids.length }} / {{ rules?.productAttributeRules.length ?? 0 }}，必填 {{ selectedRequired }}/{{ requiredCount }}</span>
              <el-button text type="primary" size="small" :disabled="!rules" @click="selectAllRequired">勾选全部必填</el-button>
              <el-button text type="primary" size="small" :disabled="!rules" @click="presetNonElectric">非电器预设</el-button>
              <el-button text size="small" :disabled="!active.selectedPids.length" @click="clearSelection">清空</el-button>
            </div>
          </div>
          <div v-if="rulesLoading" class="hint">读取类目官方属性…</div>
          <div v-else-if="rulesError" class="hint err">{{ rulesError }}</div>
          <div v-else-if="!rules" class="hint">先在左侧绑定类目，再从妙手官方规则里勾选常用属性。</div>
          <div v-else class="attr-list">
            <div v-for="rule in rules.productAttributeRules" :key="rule.pid" class="attr-row">
              <el-checkbox
                :model-value="active.selectedPids.includes(rule.pid)"
                @change="(checked: any) => togglePid(rule.pid, Boolean(checked))"
              >
                {{ rule.name }}<span v-if="rule.required" class="required">*</span>
                <span class="attr-count">{{ rule.values.length }} 项</span>
              </el-checkbox>
              <el-select
                v-if="active.selectedPids.includes(rule.pid)"
                :model-value="defaultVid(rule.pid)"
                size="small"
                filterable
                clearable
                class="attr-default"
                placeholder="默认值（AI 判断不出时补）"
                @change="(value: any) => setDefaultVid(rule.pid, value)"
              >
                <el-option v-for="value in rule.values" :key="value.vid" :label="value.name" :value="value.vid" />
              </el-select>
            </div>
          </div>
          <p class="hint">勾选后可选默认值：AI 从资料判断不出该属性时直接采用，并在写入记录里标成「默认补齐」。</p>
        </div>
      </template>

      <div v-else-if="tab === 'image'" class="card">
        <div class="card-head"><h4>类目生图模板</h4><span class="hint">生图比例 {{ active.imageRatio }}</span></div>
        <el-input v-model="active.imagePrompt" type="textarea" :rows="6" placeholder="描述商品图要保留什么、背景与光线怎么处理、禁止出现什么" @change="touch" />
        <p class="hint">这段要求会随商品一起送给图生图任务，作为处理当前图片的提示词。</p>
      </div>

      <div v-else-if="tab === 'title'" class="card">
        <div class="card-head"><h4>标题提示词模板</h4><span class="hint">一批商品按同一套要求处理</span></div>
        <el-input v-model="active.titleRule" type="textarea" :rows="6" placeholder="例如：标题 100 字符内，保留真实品名与关键规格，不写促销词" @change="touch" />
        <p class="hint">模板里的标题要求会追加到 AI 转换指令中。</p>
      </div>

      <div v-else class="card">
        <div class="card-head"><h4>包装模板</h4><span class="hint">官方属性里的包装字段一起核</span></div>
        <el-input v-model="active.packageNote" type="textarea" :rows="6" placeholder="包装尺寸与重量的填写规则，缺失时怎么处理" @change="touch" />
        <p class="hint">包装信息仍以采集资料与妙手官方规则为准，这里只写填写口径。</p>
      </div>
    </section>
    <el-empty v-else description="左侧新建一个类目模板开始" />
  </div>
</template>

<style scoped>
.tpl{display:grid;grid-template-columns:320px minmax(0,1fr);gap:16px;min-height:0}
.tpl-left{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:0}
.tpl-left-head{display:flex;align-items:center;justify-content:space-between}
.tpl-left-head h3{margin:0;font-size:14px}
.tpl-search{display:flex;gap:8px}
.tpl-results{border:1px solid var(--el-border-color-lighter);border-radius:8px;max-height:220px;overflow:auto}
.tpl-results .result{padding:8px 10px;cursor:pointer;border-bottom:1px solid var(--el-border-color-lighter)}
.tpl-results .result:last-child{border-bottom:none}
.tpl-results .result:hover{background:var(--el-fill-color-light)}
.result-name{display:flex;align-items:center;gap:8px;font-size:13px}
.result-path{color:var(--el-text-color-secondary);font-size:12px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tpl-list{flex:1;min-height:0}
.tpl-item{display:flex;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:8px;cursor:pointer}
.tpl-item:hover{background:var(--el-fill-color-light)}
.tpl-item.active{background:var(--el-color-primary-light-9);box-shadow:inset 2px 0 0 var(--el-color-primary)}
.tpl-item-main{min-width:0}
.tpl-name{font-size:13px;font-weight:600}
.tpl-meta{font-size:12px;color:var(--el-text-color-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tpl-item-side{display:flex;align-items:center;gap:4px;flex:none}
.cid{font-family:ui-monospace,monospace;font-size:11px;background:var(--el-fill-color);border-radius:4px;padding:1px 5px;color:var(--el-text-color-secondary)}
.tpl-main{display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto}
.tpl-tabs :deep(.el-tabs__header){margin-bottom:12px}
.card{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:14px}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}
.card-head h4{margin:0;font-size:14px}
.name-input{max-width:180px}
.card-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.card-grid label,.price-body label{display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--el-text-color-secondary)}
.origin{display:flex;gap:6px}
.origin :deep(.el-select){flex:1;min-width:0}
.path{margin-top:10px;font-size:12px;color:var(--el-text-color-secondary)}
.price-body{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:12px}
.formula{margin-top:10px;font-size:12px;color:var(--el-text-color-secondary)}
.attr-list{display:flex;flex-direction:column;gap:2px}
.attr-row{display:flex;align-items:center;gap:10px;min-height:28px}
.attr-row .el-checkbox{flex:0 0 auto;margin-right:0}
.attr-default{width:230px;margin-left:auto}
.attr-actions{display:flex;align-items:center;gap:4px}
.required{color:var(--el-color-danger);margin-left:2px}
.attr-count{color:var(--el-text-color-placeholder);font-size:11px;margin-left:6px}
.hint{font-size:12px;color:var(--el-text-color-secondary)}
.hint.err{color:var(--el-color-danger)}
@media(max-width:1100px){.tpl{grid-template-columns:1fr}.card-grid,.price-body,.attr-list{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
