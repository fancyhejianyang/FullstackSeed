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
  (event: 'create', group?: string): void;
  (event: 'remove', id: string): void;
}>();

/** 顶部模板类型：与参考产品一致，一条模板对不同环节给不同提示词。 */
const KINDS = [
  { key: 'category', label: '常用 Temu 类目' },
  { key: 'tk', label: '常用 TK 类目' },
  { key: 'image', label: '类目生图模板' },
  { key: 'title', label: '标题提示词模板' },
  { key: 'package', label: '包装模板' },
  { key: 'manual', label: '说明书模板' },
] as const;
type KindKey = typeof KINDS[number]['key'];

const tab = ref<KindKey>('category');
const groupFilter = ref('全部');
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

const groups = computed(() => {
  const base = ['通用模板', '饰品配件', '玩具礼品', '服饰箱包', '自定义模板'];
  const used = props.templates.map((item) => item.groupName).filter(Boolean);
  return ['全部', ...new Set([...base, ...used])];
});
const visibleTemplates = computed(() => (groupFilter.value === '全部'
  ? props.templates
  : props.templates.filter((item) => item.groupName === groupFilter.value)));
const groupCount = computed(() => {
  const map = new Map<string, number>();
  for (const item of props.templates) map.set(item.groupName || '通用模板', (map.get(item.groupName || '通用模板') ?? 0) + 1);
  return map;
});

/** 产地字典：省份存妙手地区 ID（广东省 = 43000000000006），不能手填。 */
const originCountries = ref<MiaoshouOriginCountry[]>([]);
const originLoading = ref(false);
const selectedCountry = computed(() => originCountries.value.find((item) => item.code === active.value?.originCountry) ?? null);
const provinceOptions = computed(() => selectedCountry.value?.provinces ?? []);

/** 已绑定的常用类目：卡片网格，点卡片切换主类目。 */
const boundCards = computed(() => active.value?.boundCategories ?? []);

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

/** 老模板里存的是"广东省"，字典到了之后换成 ID，避免下拉空白。 */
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

/** 旧模板只存了主类目，没有卡片列表；打开时补一张，避免"明明绑了类目却显示空"。 */
function alignCategories() {
  const current = active.value;
  if (!current || current.boundCategories.length || !current.categoryId) return;
  current.boundCategories = [{ cid: current.categoryId, name: current.categoryName || current.categoryId, path: current.categoryPath }];
  emit('change');
}

onMounted(async () => {
  await loadOriginOptions();
  alignOrigin();
  alignCategories();
});

function touch() {
  if (active.value) active.value.updatedAt = Date.now();
  emit('change');
}

/**
 * 图片提示词按「第几张」编辑（参考妙手模板页）：左侧编号胶囊选一张，右侧改这张的名称与提示词。
 * 一张图一段长文本比竖排六个输入框更容易写清楚，也能一眼看出整套图缺哪张。
 */
const DEFAULT_IMAGE_NAMES = ['白底主图', '主图1', '主图2', '细节1', '细节2', '场景1', '场景2', '尺寸图'];
const imageIndex = ref(0);
const carousel = computed(() => active.value?.carouselPrompts ?? []);
const currentImage = computed(() => carousel.value[imageIndex.value] ?? null);
const currentImageName = computed(() => {
  const item = currentImage.value;
  if (!item) return '';
  return item.name || DEFAULT_IMAGE_NAMES[imageIndex.value] || `第${imageIndex.value + 1}张`;
});
const promptChars = computed(() => (currentImage.value?.prompt ?? '').length);
watch(carousel, (list) => {
  if (imageIndex.value > list.length - 1) imageIndex.value = Math.max(0, list.length - 1);
});

function errorText(error: unknown, fallback: string) {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  return error instanceof Error ? error.message : fallback;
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

/** 绑定类目：既设成主类目，也记进常用类目卡片，之后换商品可直接点选。 */
function bindCategory(item: { cid: string; name: string; path: string }) {
  if (!active.value) return;
  const exists = active.value.boundCategories.some((bound) => bound.cid === item.cid);
  if (!exists) active.value.boundCategories = [...active.value.boundCategories, { cid: item.cid, name: item.name, path: item.path }];
  active.value.categoryId = item.cid;
  active.value.categoryName = item.name;
  active.value.categoryPath = item.path;
  results.value = [];
  keyword.value = '';
  touch();
  ElMessage.success(`已绑定类目 ${item.name}（${item.cid}）`);
}

function setPrimary(card: { cid: string; name: string; path?: string }) {
  if (!active.value) return;
  active.value.categoryId = card.cid;
  active.value.categoryName = card.name;
  active.value.categoryPath = card.path ?? '';
  touch();
}

function removeBound(cid: string) {
  if (!active.value) return;
  active.value.boundCategories = active.value.boundCategories.filter((item) => item.cid !== cid);
  if (active.value.categoryId === cid) {
    const next = active.value.boundCategories[0];
    active.value.categoryId = next?.cid ?? '';
    active.value.categoryName = next?.name ?? '';
    active.value.categoryPath = next?.path ?? '';
  }
  touch();
}

/** 生成时按商品实际类目匹配：把候选类目一起交给模型做分类兜底。 */
function toggleAllBound() {
  if (!active.value) return;
  ElMessage.info(active.value.boundCategories.length
    ? `已绑定 ${active.value.boundCategories.length} 个类目，生成时模型会在这几个类目里选最贴近的`
    : '还没有绑定类目，用左侧搜索添加');
}

function togglePid(pid: number, checked: boolean) {
  if (!active.value) return;
  const set = new Set(active.value.selectedPids);
  if (checked) set.add(pid);
  else {
    set.delete(pid);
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
 * 非电器预设：是否带电池=否 / 供电方式=无需接电使用。
 * 这两项会豁免电池类型、容量、工作电压、插头规格等 6 个必填项。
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

/** 轮播图提示词：第 N 张生成什么，按顺序排。 */
function addCarousel() {
  if (!active.value) return;
  const index = active.value.carouselPrompts.length;
  active.value.carouselPrompts = [
    ...active.value.carouselPrompts,
    { ratio: active.value.imageRatio || '1:1', name: DEFAULT_IMAGE_NAMES[index] ?? `第${index + 1}张`, prompt: '' },
  ];
  imageIndex.value = index;
  touch();
}
function removeCarousel(index: number) {
  if (!active.value) return;
  active.value.carouselPrompts = active.value.carouselPrompts.filter((_, position) => position !== index);
  if (imageIndex.value >= active.value.carouselPrompts.length) {
    imageIndex.value = Math.max(0, active.value.carouselPrompts.length - 1);
  }
  touch();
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
watch(() => props.activeId, () => { results.value = []; keyword.value = ''; alignOrigin(); alignCategories(); });
watch(originCountries, () => { alignOrigin(); });
</script>

<template>
  <div class="tpl">
    <aside class="tpl-left">
      <header class="tpl-left-head">
        <h3>类目生图模板</h3>
        <el-button text type="primary" size="small" @click="emit('create', groupFilter === '全部' ? '通用模板' : groupFilter)">+ 新建</el-button>
      </header>
      <div class="group-list">
        <button
          v-for="group in groups"
          :key="group"
          class="group"
          :class="{ active: groupFilter === group }"
          @click="groupFilter = group"
        >
          <span>{{ group }}</span>
          <span class="group-count">{{ group === '全部' ? templates.length : (groupCount.get(group) ?? 0) }}</span>
        </button>
      </div>
      <el-scrollbar class="tpl-list">
        <div
          v-for="item in visibleTemplates"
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
            <el-button text size="small" @click.stop="emit('remove', item.id)">删</el-button>
          </div>
        </div>
        <el-empty v-if="!visibleTemplates.length" :description="`「${groupFilter}」下还没有模板`" :image-size="60" />
      </el-scrollbar>
    </aside>

    <section v-if="active" class="tpl-main">
      <div class="name-row">
        <el-input v-model="active.name" size="small" placeholder="模板名称" class="name-input" @change="touch" />
        <el-select v-model="active.groupName" size="small" class="group-select" @change="touch">
          <el-option v-for="group in groups.filter((item) => item !== '全部')" :key="group" :label="group" :value="group" />
        </el-select>
        <span class="hint">主体类目 {{ active.categoryId || '未绑定' }}</span>
        <span class="autosave">已自动保存</span>
      </div>

      <div class="apply-bar">
        <div class="apply-left">
          <span class="apply-title">适用类目</span>
          <span class="hint">已绑定 {{ boundCards.length }} 个，按商品类目自动套用这套提示词</span>
          <div class="apply-chips">
            <span
              v-for="card in boundCards"
              :key="card.cid"
              class="apply-chip"
              :class="{ primary: card.cid === active.categoryId }"
            >Temu · {{ card.name }}</span>
            <span v-if="!boundCards.length" class="hint">还没有绑定类目</span>
          </div>
        </div>
        <el-button size="small" type="primary" @click="tab = 'category'">设置适用类目</el-button>
      </div>

      <div class="kind-tabs">
        <button
          v-for="kind in KINDS"
          :key="kind.key"
          class="kind"
          :class="{ active: tab === kind.key }"
          @click="tab = kind.key"
        >{{ kind.label }}</button>
      </div>

      <template v-if="tab === 'category'">
        <div class="card">
          <div class="card-head">
            <h4>绑定常用类目</h4>
            <div class="head-tools">
              <el-input v-model="keyword" size="small" placeholder="搜索类目名称或 ID" class="kw" @keyup.enter="search" />
              <el-button size="small" :loading="searching" @click="search">搜索</el-button>
              <el-button size="small" text type="primary" @click="toggleAllBound">全选</el-button>
            </div>
          </div>
          <div v-if="results.length" class="results">
            <div v-for="item in results" :key="item.cid" class="result" @click="bindCategory(item)">
              <div class="result-name">{{ item.name }}<span class="cid">{{ item.cid }}</span></div>
              <div class="result-path">{{ item.path }}</div>
            </div>
          </div>
          <div class="cat-grid">
            <div
              v-for="card in boundCards"
              :key="card.cid"
              class="cat-card"
              :class="{ primary: card.cid === active.categoryId }"
              @click="setPrimary(card)"
            >
              <div class="cat-thumb">{{ card.name.slice(0, 6) }}</div>
              <div class="cat-info">
                <div class="cat-name">{{ card.name }}</div>
                <div class="cat-meta">ID: {{ card.cid }}</div>
              </div>
              <el-button text size="small" class="cat-remove" @click.stop="removeBound(card.cid)">×</el-button>
            </div>
            <div v-if="!boundCards.length" class="cat-empty">还没有绑定类目，用右上角搜索添加；一张卡片对应一个叶子类目。</div>
          </div>
          <p class="hint">点卡片切换主类目；主类目决定属性枚举与价格公式，其余类目作为 AI 分类的候选。</p>
        </div>

        <div class="card">
          <div class="card-head"><h4>基础设置</h4><span class="hint">比例、单位、默认产地</span></div>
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
        </div>

        <div class="card">
          <div class="card-head"><h4>价格设置</h4><span class="hint">先选方式，只展开对应填写项</span></div>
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
            最终价 =（采集价 + 利润 + 头程 + 汇率）÷ 系数 · 采集价 118.02 元 → <b>{{ samplePrice }}</b> 元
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
          <div v-else-if="!rules" class="hint">先绑定类目，再从妙手官方规则里勾选常用属性。</div>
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
          <p class="hint">勾选后可选默认值：AI 判断不出来时直接采用，并在写入记录里标成「默认补齐」。</p>
        </div>
      </template>

      <div v-else-if="tab === 'tk'" class="card">
        <div class="card-head"><h4>常用 TK 类目</h4><span class="hint">TikTok 站点</span></div>
        <el-alert type="info" :closable="false" show-icon>
          <template #title>妙手开放平台当前只提供 Temu（pddkj）类目树，TK 站点类目接口未开放</template>
          <p class="alert-body">这里先保留位置：等妙手开放 TK 类目后，绑定方式与 Temu 一致（搜索类目 → 选中卡片 → 生图/标题按该类目出）。现在把同一批商品投到 TK，需要先在妙手网页端建 TK 类目模板。</p>
        </el-alert>
      </div>

      <div v-else-if="tab === 'image'" class="card">
        <div class="card-head">
          <h4>商品图提示词</h4>
          <div class="head-tools">
            <span class="hint">一套 {{ carousel.length }} 张 · 按编号顺序生成</span>
            <el-button text type="primary" size="small" @click="addCarousel">+ 新增提示词</el-button>
          </div>
        </div>

        <div class="shot-chips">
          <button
            v-for="(item, index) in carousel"
            :key="index"
            type="button"
            class="shot"
            :class="{ active: index === imageIndex }"
            @click="imageIndex = index"
          >
            <em>{{ index + 1 }}</em>{{ item.name || DEFAULT_IMAGE_NAMES[index] || `第${index + 1}张` }}
          </button>
          <span v-if="!carousel.length" class="hint">还没有提示词，点右上角「新增提示词」从白底主图开始。</span>
        </div>

        <div v-if="currentImage" class="shot-editor">
          <div class="shot-main">
            <div class="shot-row">
              <span class="shot-label">第 {{ imageIndex + 1 }} 张名称</span>
              <el-input
                :model-value="currentImageName"
                size="small"
                placeholder="白底主图"
                class="shot-name-input"
                @update:model-value="(value: string) => { currentImage.name = value; touch(); }"
              />
              <el-select v-model="currentImage.ratio" size="small" class="shot-ratio" @change="touch">
                <el-option v-for="ratio in ['1:1', '3:4', '4:3', '16:9']" :key="ratio" :label="ratio" :value="ratio" />
              </el-select>
              <el-button text size="small" type="danger" @click="removeCarousel(imageIndex)">删除此张</el-button>
            </div>
            <div class="shot-label">图片提示词</div>
            <el-input
              v-model="currentImage.prompt"
              type="textarea"
              :rows="12"
              placeholder="这张图要拍什么、怎么构图、用什么背景与光线、禁止出现什么"
              @change="touch"
            />
            <div class="shot-count">{{ promptChars }} 字</div>
          </div>

          <aside class="shot-side">
            <h5>整套图建议顺序</h5>
            <ol>
              <li v-for="(name, index) in DEFAULT_IMAGE_NAMES" :key="name" :class="{ on: index === imageIndex }">
                <em>{{ index + 1 }}</em>{{ name }}
              </li>
            </ol>
            <p class="hint">第 1 张进主图，其余进轮播；哪张用不上就删除，别留空提示词。</p>
          </aside>
        </div>

        <div class="card-head sub"><h4>类目生图总要求</h4><span class="hint">整段提示词，随商品一起送给图生图</span></div>
        <el-input v-model="active.imagePrompt" type="textarea" :rows="5" placeholder="描述商品图要保留什么、背景与光线怎么处理、禁止出现什么" @change="touch" />
      </div>

      <div v-else-if="tab === 'title'" class="card">
        <div class="card-head"><h4>标题提示词模板</h4><span class="hint">一批商品按同一套要求处理</span></div>
        <el-input v-model="active.titleRule" type="textarea" :rows="6" placeholder="例如：标题 100 字符内，保留真实品名与关键规格，不写促销词" @change="touch" />
        <p class="hint">模板里的标题要求会追加到 AI 处理指令中；标题长度上限另在「上架与自动化设置」里配置。</p>
      </div>

      <div v-else-if="tab === 'package'" class="card">
        <div class="card-head"><h4>包装模板</h4><span class="hint">官方属性里的包装字段一起核</span></div>
        <el-input v-model="active.packageNote" type="textarea" :rows="6" placeholder="包装尺寸与重量的填写规则，缺失时怎么处理" @change="touch" />
        <p class="hint">包装信息仍以采集资料与妙手官方规则为准，这里只写填写口径。</p>

        <div class="card-head sub">
          <h4>默认包装尺寸 / 重量</h4>
          <span class="hint">资料没写时兜底，留 0 不兜底</span>
        </div>
        <div class="price-body">
          <label>长（cm）<el-input-number v-model="active.defaultPackage.length" :min="0" :max="500" :precision="2" size="small" @change="touch" /></label>
          <label>宽（cm）<el-input-number v-model="active.defaultPackage.width" :min="0" :max="500" :precision="2" size="small" @change="touch" /></label>
          <label>高（cm）<el-input-number v-model="active.defaultPackage.height" :min="0" :max="500" :precision="2" size="small" @change="touch" /></label>
          <label>重量（g）<el-input-number v-model="active.defaultPackage.weight" :min="0" :max="100000" :precision="0" size="small" @change="touch" /></label>
        </div>
        <p class="hint">
          只补 SKU 里空着的字段，不覆盖 AI 从采集资料读到的真实值；补了哪些字段会记进 `defaultedFields`，
          在「完整数据」里可查。四项全为 0 时保持旧行为：资料缺尺寸重量就留缺项。
        </p>
      </div>

      <div v-else class="card">
        <div class="card-head"><h4>说明书模板</h4><span class="hint">材质、合规、使用说明的口径</span></div>
        <el-input
          v-model="active.manualNote"
          type="textarea"
          :rows="6"
          placeholder="例如：食品接触类必须写明材质与可接触温度；儿童用品标注适用年龄；不得出现医疗功效描述"
          @change="touch"
        />
        <p class="hint">这段说明会随商品资料一起给模型，用来约束属性填写与文案表述，不会直接写进商品标题。</p>
      </div>
    </section>
    <el-empty v-else description="左侧新建一个类目模板开始" />
  </div>
</template>

<style scoped>
.tpl{display:grid;grid-template-columns:268px minmax(0,1fr);gap:16px;min-height:0}
.tpl-left{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px;min-height:0}
.tpl-left-head{display:flex;align-items:center;justify-content:space-between}
.tpl-left-head h3{margin:0;font-size:13px}
.group-list{display:flex;flex-wrap:wrap;gap:4px}
.group{display:flex;align-items:center;gap:4px;border:1px solid var(--el-border-color-lighter);background:transparent;border-radius:14px;padding:3px 9px;font-size:12px;cursor:pointer;color:var(--el-text-color-regular)}
.group:hover{border-color:var(--el-color-primary-light-5)}
.group.active{background:var(--el-color-primary-light-9);border-color:var(--el-color-primary-light-5);color:var(--el-color-primary)}
.group-count{font-size:10px;color:var(--el-text-color-placeholder)}
.tpl-list{flex:1;min-height:0}
.tpl-item{display:flex;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:8px;cursor:pointer}
.tpl-item:hover{background:var(--el-fill-color-light)}
.tpl-item.active{background:var(--el-color-primary-light-9);box-shadow:inset 2px 0 0 var(--el-color-primary)}
.tpl-item-main{min-width:0}
.tpl-name{font-size:13px;font-weight:600}
.tpl-meta{font-size:11px;color:var(--el-text-color-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tpl-item-side{display:flex;align-items:center;gap:4px;flex:none}
.cid{font-family:ui-monospace,monospace;font-size:11px;background:var(--el-fill-color);border-radius:4px;padding:1px 5px;color:var(--el-text-color-secondary)}
.tpl-main{display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;padding-right:2px}
.kind-tabs{display:flex;align-items:center;gap:2px;border-bottom:1px solid var(--el-border-color-lighter);padding-bottom:6px;flex-wrap:wrap}
.kind{border:none;background:transparent;font-size:13px;color:var(--el-text-color-regular);padding:6px 10px;border-radius:6px;cursor:pointer}
.kind:hover{background:var(--el-fill-color-light)}
.kind.active{color:var(--el-color-primary);background:var(--el-color-primary-light-9);font-weight:600}
.autosave{margin-left:auto;font-size:11px;color:var(--el-text-color-placeholder)}
.name-row{display:flex;align-items:center;gap:10px}
.name-input{max-width:220px}
.group-select{width:130px}
/* 适用类目条：一条横向说明 + 已绑定 chips + 右侧设置按钮，和妙手模板页一致 */
.apply-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:8px 12px;border:1px solid var(--el-border-color-lighter);border-radius:8px;background:var(--el-fill-color-lighter)}
.apply-left{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.apply-title{font-size:12px;font-weight:600;color:var(--el-text-color-primary)}
.apply-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.apply-chip{padding:2px 8px;border-radius:4px;font-size:11px;color:var(--el-text-color-regular);
  background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter)}
.apply-chip.primary{color:var(--el-color-primary);border-color:var(--el-color-primary-light-5);background:var(--el-color-primary-light-9)}
/* 图片提示词：编号胶囊 + 单张编辑器 + 右侧建议 */
.shot-chips{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.shot{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:6px;cursor:pointer;
  font-size:12px;color:var(--el-text-color-regular);background:var(--el-fill-color-light);border:1px solid transparent}
.shot em{font-style:normal;font-size:11px;color:var(--el-text-color-placeholder)}
.shot:hover{color:var(--el-color-primary)}
.shot.active{color:var(--el-color-primary);background:var(--el-color-primary-light-9);border-color:var(--el-color-primary-light-5);font-weight:500}
.shot.active em{color:var(--el-color-primary)}
.shot-editor{display:grid;grid-template-columns:minmax(0,1fr) 190px;gap:14px}
.shot-main{display:flex;flex-direction:column;gap:8px;min-width:0}
.shot-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.shot-label{font-size:12px;color:var(--el-text-color-secondary)}
.shot-name-input{max-width:180px}
.shot-ratio{width:88px}
.shot-count{text-align:right;font-size:11px;color:var(--el-text-color-placeholder);margin-top:-4px}
.shot-side{border-left:1px dashed var(--el-border-color-lighter);padding-left:12px}
.shot-side h5{margin:0 0 8px;font-size:12px;color:var(--el-text-color-primary)}
.shot-side ol{margin:0 0 8px;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}
.shot-side li{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--el-text-color-secondary)}
.shot-side li em{font-style:normal;width:16px;height:16px;border-radius:50%;font-size:10px;
  display:inline-flex;align-items:center;justify-content:center;background:var(--el-fill-color);color:var(--el-text-color-placeholder)}
.shot-side li.on{color:var(--el-color-primary)}
.shot-side li.on em{background:var(--el-color-primary);color:#fff}
@media(max-width:1100px){.shot-editor{grid-template-columns:minmax(0,1fr)}.shot-side{border-left:0;padding-left:0;border-top:1px dashed var(--el-border-color-lighter);padding-top:10px}}
.card{background:var(--el-bg-color);border:1px solid var(--el-border-color-lighter);border-radius:10px;padding:14px}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}
.card-head.sub{margin-top:14px}
.card-head h4{margin:0;font-size:13px}
.head-tools{display:flex;align-items:center;gap:6px}
.kw{width:180px}
.results{border:1px solid var(--el-border-color-lighter);border-radius:8px;max-height:200px;overflow:auto;margin-bottom:10px}
.result{padding:7px 10px;cursor:pointer;border-bottom:1px solid var(--el-border-color-lighter)}
.result:last-child{border-bottom:none}
.result:hover{background:var(--el-fill-color-light)}
.result-name{display:flex;align-items:center;gap:8px;font-size:12.5px}
.result-path{color:var(--el-text-color-secondary);font-size:11px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.cat-card{position:relative;display:flex;gap:8px;align-items:center;border:1px solid var(--el-border-color-lighter);border-radius:8px;padding:8px;cursor:pointer;background:var(--el-bg-color)}
.cat-card:hover{border-color:var(--el-color-primary-light-5)}
.cat-card.primary{border-color:var(--el-color-primary);box-shadow:0 0 0 1px var(--el-color-primary-light-7) inset}
.cat-thumb{width:34px;height:34px;border-radius:6px;background:var(--el-fill-color);display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--el-text-color-secondary);flex:none;overflow:hidden;text-align:center;line-height:1.1}
.cat-info{min-width:0}
.cat-name{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cat-meta{font-size:11px;color:var(--el-text-color-placeholder)}
.cat-remove{position:absolute;top:2px;right:2px;padding:0;height:18px;width:18px;min-width:18px;font-size:12px;color:var(--el-text-color-placeholder)}
.cat-empty{grid-column:1/-1;font-size:12px;color:var(--el-text-color-placeholder);padding:8px 0}
.card-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.card-grid label,.price-body label{display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--el-text-color-secondary)}
.origin{display:flex;gap:6px}
.origin :deep(.el-select){flex:1;min-width:0}
.price-body{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:12px}
.formula{margin-top:10px;font-size:12px;color:var(--el-text-color-secondary)}
.attr-list{display:flex;flex-direction:column;gap:2px}
.attr-row{display:flex;align-items:center;gap:10px;min-height:28px}
.attr-row .el-checkbox{flex:0 0 auto;margin-right:0}
.attr-default{width:210px;margin-left:auto}
.attr-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.required{color:var(--el-color-danger);margin-left:2px}
.attr-count{color:var(--el-text-color-placeholder);font-size:11px;margin-left:6px}
.carousel-list{display:flex;flex-direction:column;gap:8px;margin-bottom:4px}
.carousel-item{display:grid;grid-template-columns:66px minmax(0,1fr) 116px;gap:10px;align-items:start}
.carousel-index{font-size:12px;color:var(--el-text-color-secondary);padding-top:6px}
.carousel-side{display:flex;flex-direction:column;gap:4px}
.alert-body{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--el-text-color-regular)}
.hint{font-size:12px;color:var(--el-text-color-secondary);margin:8px 0 0}
.hint.err{color:var(--el-color-danger)}
@media(max-width:1200px){.tpl{grid-template-columns:1fr}.card-grid,.price-body{grid-template-columns:repeat(2,minmax(0,1fr))}.carousel-item{grid-template-columns:1fr}}
</style>
