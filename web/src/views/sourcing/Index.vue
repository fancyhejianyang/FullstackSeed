<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import Input from '@/components/Input.vue';
import InputNumber from '@/components/InputNumber.vue';
import Select, { type SelectOption } from '@/components/Select.vue';
import {
  getSourcingFilters,
  getSourcingSites,
  getSourcingCapabilities,
  saveSourcingProducts,
  deleteCollectedSourcingProduct,
  listCollectedSourcingProducts,
  importSourcingExcel,
  listTemuShops,
  createTemuListingDraft,
  listSourcingCollectionRules,
  listSourcingCollectionRuns,
  createSourcingCollectionRule,
  setSourcingCollectionRuleActive,
  searchSourcingByImage,
  searchSourcingBySeller,
  searchSourcingProducts,
  listSourcingCategories,
  uploadSourcingImage,
  type SourcingCategoryNode,
  type SourcingFilterCode,
  type SourcingListResult,
  type SourcingProduct,
  type SourcingSiteCode,
  type SourcingSortField,
} from '@/api/sourcing';
import ImageSearchDialog, { type ImageSearchPayload } from './ImageSearchDialog.vue';
import DetailDrawer from './DetailDrawer.vue';

const PAGE_SIZE = 20;
const router = useRouter();

// ---------- 站点 / 筛选字典 ----------
const siteOptions = ref<SelectOption[]>([]);
const filterOptions = ref<SelectOption[]>([]);
const site = ref<SourcingSiteCode>('en');
const mockMode = ref(false);

const sortOptions: SelectOption[] = [
  { value: 'default', text: '综合排序' },
  { value: 'price-asc', text: '价格从低到高' },
  { value: 'price-desc', text: '价格从高到低' },
  { value: 'monthSold-desc', text: '月销从高到低' },
  { value: 'rePurchaseRate-desc', text: '复购率从高到低' },
];

// ---------- 查询条件 ----------
const keyword = ref('');
const sortKey = ref('default');
const filters = ref<SourcingFilterCode[]>([]);
const priceStart = ref<number | null>(null);
const priceEnd = ref<number | null>(null);
const activeCategory = ref<{ categoryId: number; name: string } | null>(null);
const sellerOpenId = ref('');

// ---------- 结果 ----------
const items = ref<SourcingProduct[]>([]);
const page = ref(0);
const hasMore = ref(false);
const loading = ref(false);
const searched = ref(false);
const resultNote = ref('');
const recordsVisible = ref(false);
const recordsLoading = ref(false);
const collectedProducts = ref<Array<{ id: number; offerId: string; title: string; imageUrl: string | null; detailUrl: string; productData: SourcingProduct; collectedAt: string; source: string }>>([]);
const recordsTotal = ref(0);
const recordsPage = ref(1);
const recordsPageSize = ref(20);
const shopPickerVisible = ref(false);
const draftShopOptions = ref<Array<{ id: number; name: string; channel: string; region: string; isEnabled: boolean }>>([]);
const selectedSourceProductId = ref<number | null>(null);
const selectedTemuShopId = ref<number | null>(null);
const draftCreating = ref(false);
const collectionVisible = ref(false);
const collectionRules = ref<Array<{ id: number; name: string; keyword: string; country: string; intervalMinutes: number; isActive: boolean; lastStatus: string; lastError: string | null }>>([]);
const collectionRuns = ref<Array<{ id: number; source: string; status: string; foundCount: number; savedCount: number; errorMessage: string | null; createdAt: string }>>([]);
const ruleName = ref('');
const ruleKeyword = ref('');
const ruleInterval = ref(60);

async function loadCollectionRecords(targetPage = 1) {
  recordsLoading.value = true;
  try {
    const result = await listCollectedSourcingProducts({ page: targetPage, pageSize: recordsPageSize.value });
    collectedProducts.value = result.list;
    recordsTotal.value = result.total;
    recordsPage.value = result.page;
  } finally {
    recordsLoading.value = false;
  }
}

/** 删除采集记录：确认后物理删除，仅影响采集记录本身，已生成的 Temu 草稿不受影响 */
async function removeCollectedRecord(row: { id: number; title: string }) {
  try {
    await ElMessageBox.confirm(`确定删除采集记录「${row.title.slice(0, 30)}${row.title.length > 30 ? '…' : ''}」吗？`, '删除采集记录', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  try {
    await deleteCollectedSourcingProduct(row.id);
    ElMessage.success('已删除');
    // 当前页删空时回退一页，避免停在空页
    const nextPage = collectedProducts.value.length === 1 && recordsPage.value > 1
      ? recordsPage.value - 1
      : recordsPage.value;
    await loadCollectionRecords(nextPage);
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error(message || '删除失败，请重试');
  }
}

async function openCollectionRecords() {
  recordsVisible.value = true;
  await loadCollectionRecords(1);
}

const importing = ref(false);

const SOURCE_LABELS: Record<string, string> = {
  browser_extension: '浏览器插件',
  excel_import: 'Excel 导入',
  manual: '手动采集',
  scheduled: '定时采集',
};
function sourceLabel(source: string) {
  return SOURCE_LABELS[source] ?? source ?? '—';
}

/** Excel 批量导入：列名不固定（后端按别名识别表头），入库与插件同一条去重路径 */
async function importExcel(file: File) {
  importing.value = true;
  try {
    const result = await importSourcingExcel(file);
    ElMessage.success(`导入完成：写入 ${result.saved} 条${result.skipped ? `，跳过 ${result.skipped} 条` : ''}`);
    if (result.errors?.length) {
      void ElMessageBox.alert(
        result.errors.map((item) => `第 ${item.row} 行：${item.reason}`).join('<br/>'),
        '部分行没有导入',
        { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' },
      );
    }
    await loadCollectionRecords(1);
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error(message || 'Excel 导入失败');
  } finally {
    importing.value = false;
  }
}

async function openTemuShopPicker(sourceProductId: number) {
  selectedSourceProductId.value = sourceProductId;
  selectedTemuShopId.value = null;
  const shops = await listTemuShops();
  draftShopOptions.value = shops.filter((shop) => shop.channel === 'temu' && shop.isEnabled);
  if (!draftShopOptions.value.length) {
    ElMessage.warning('请先在店铺管理中添加并启用 Temu 店铺');
    await router.push('/shops');
    return;
  }
  shopPickerVisible.value = true;
}

async function createTemuDraftFromSource() {
  if (!selectedSourceProductId.value || !selectedTemuShopId.value) {
    ElMessage.warning('请选择 Temu 店铺');
    return;
  }
  draftCreating.value = true;
  try {
    const draft = await createTemuListingDraft({ sourceProductId: selectedSourceProductId.value, shopId: selectedTemuShopId.value });
    shopPickerVisible.value = false;
    await router.push({ path: '/sourcing/temu-drafts', query: { edit: String(draft.id) } });
  } finally {
    draftCreating.value = false;
  }
}

function openCollectedProduct(detailUrl: string) {
  if (detailUrl) window.open(detailUrl, '_blank', 'noopener');
}

async function openCollections() {
  collectionVisible.value = true;
  const [rules, runs] = await Promise.all([listSourcingCollectionRules(), listSourcingCollectionRuns()]);
  collectionRules.value = rules;
  collectionRuns.value = runs.list;
}

async function addCollectionRule() {
  if (!ruleName.value.trim() || !ruleKeyword.value.trim()) { ElMessage.warning('请填写规则名称和关键词'); return; }
  await createSourcingCollectionRule({ name: ruleName.value.trim(), keyword: ruleKeyword.value.trim(), country: site.value, intervalMinutes: ruleInterval.value });
  ruleName.value = ''; ruleKeyword.value = '';
  await openCollections();
}

async function toggleCollectionRule(rule: { id: number; isActive: boolean }) {
  await setSourcingCollectionRuleActive(rule.id, !rule.isActive);
  await openCollections();
}

type SearchMode = 'keyword' | 'image' | 'seller';
const mode = ref<SearchMode>('keyword');
const imagePayload = ref<{ imageAddress?: string; imageId?: string } | null>(null);

const emptyText = computed(() => {
  if (!searched.value) return '输入关键词后搜索商品';
  if (mode.value === 'image') return '没有匹配到图片结果';
  return '没有找到匹配的商品';
});

function sortToParams(): { sortField?: SourcingSortField; sortOrder?: 'asc' | 'desc' } {
  if (sortKey.value === 'default') return {};
  const [sortField, sortOrder] = sortKey.value.split('-') as [SourcingSortField, 'asc' | 'desc'];
  return { sortField, sortOrder };
}

async function requestPage(targetPage: number): Promise<SourcingListResult> {
  const paging = {
    country: site.value,
    beginPage: targetPage,
    pageSize: PAGE_SIZE,
  };

  if (mode.value === 'image') {
    if (!imagePayload.value) throw new Error('缺少图片参数');
    return searchSourcingByImage({
      ...paging,
      ...imagePayload.value,
      categoryId: activeCategory.value?.categoryId,
    });
  }

  if (mode.value === 'seller') {
    return searchSourcingBySeller({ ...paging, sellerOpenId: sellerOpenId.value });
  }

  return searchSourcingProducts({
    ...paging,
    keyword: keyword.value.trim(),
    categoryId: activeCategory.value?.categoryId,
    filter: filters.value.length ? filters.value.join(',') : undefined,
    priceStart: priceStart.value ?? undefined,
    priceEnd: priceEnd.value ?? undefined,
    ...sortToParams(),
  });
}

async function loadPage(targetPage: number, replace: boolean) {
  if (loading.value) return;
  loading.value = true;
  try {
    const result = await requestPage(targetPage);
    items.value = replace ? result.items : [...items.value, ...result.items];
    page.value = result.page;
    hasMore.value = result.hasMore;
    resultNote.value = result.note ?? '';
    searched.value = true;
  } catch {
    if (replace) {
      items.value = [];
      hasMore.value = false;
    }
  } finally {
    loading.value = false;
  }
}

async function search() {
  if (mode.value === 'keyword') {
    if (!keyword.value.trim()) {
      ElMessage.warning('请输入搜索关键词');
      return;
    }
    sellerOpenId.value = '';
  }
  await loadPage(1, true);
}

function loadMore() {
  if (!hasMore.value || loading.value) return;
  loadPage(page.value + 1, false);
}

async function saveCurrentResults() {
  if (!items.value.length) return;
  try {
    const result = await saveSourcingProducts(items.value);
    ElMessage.success(`已保存 ${result.saved} 条采集记录`);
  } catch { /* request interceptor displays the error */ }
}

/** 条件变化：已经搜索过才自动重查，避免空关键词时反复报错 */
function researchIfNeeded() {
  if (!searched.value || mode.value === 'image') return;
  if (mode.value === 'keyword' && !keyword.value.trim()) return;
  loadPage(1, true);
}

function handleSiteChange() {
  researchIfNeeded();
}

function handleFilterChange() {
  researchIfNeeded();
}

function handleSortChange() {
  researchIfNeeded();
}

function clearCategory() {
  activeCategory.value = null;
  if (searched.value) loadPage(1, true);
}

// ---------- 类目树 ----------
const treeRef = ref();
const treeProps = { label: 'name', children: 'children' };

async function loadCategoryNode(node: { level: number; data: SourcingCategoryNode }, resolve: (data: unknown[]) => void) {
  try {
    const result = await listSourcingCategories({
      categoryId: node.level === 0 ? 0 : node.data.categoryId,
      country: site.value,
    });
    resolve(result.items);
  } catch {
    resolve([]);
  }
}

function handleCategoryClick(node: SourcingCategoryNode) {
  activeCategory.value = { categoryId: node.categoryId, name: node.name };
  if (mode.value === 'keyword' && !keyword.value.trim()) {
    ElMessage.warning('已选中类目，再输入关键词即可按类目搜索');
    return;
  }
  loadPage(1, true);
}

// ---------- 图片搜索 ----------
const imageVisible = ref(false);

async function handleImageSubmit(payload: ImageSearchPayload) {
  if (payload.type === 'url') {
    imagePayload.value = { imageAddress: payload.imageAddress };
  } else {
    try {
      const uploaded = await uploadSourcingImage({ imageBase64: payload.imageBase64 });
      if (!uploaded.usable) {
        ElMessage.error(uploaded.note || '图片上传未拿到有效 imageId，请改用图片地址搜索');
        return;
      }
      imagePayload.value = { imageId: uploaded.imageId };
    } catch {
      return;
    }
  }
  imageVisible.value = false;
  mode.value = 'image';
  sellerOpenId.value = '';
  keyword.value = '';
  await loadPage(1, true);
}

// ---------- 店铺 ----------
async function handleSellerSearch(openId: string) {
  sellerOpenId.value = openId;
  mode.value = 'seller';
  keyword.value = '';
  imagePayload.value = null;
  await loadPage(1, true);
}

function resetToKeyword() {
  mode.value = 'keyword';
  imagePayload.value = null;
  sellerOpenId.value = '';
  items.value = [];
  searched.value = false;
  resultNote.value = '';
}

// ---------- 详情抽屉 ----------
const detailVisible = ref(false);
const detailOfferId = ref<number | null>(null);

function openDetail(item: SourcingProduct) {
  detailOfferId.value = item.offerId;
  detailVisible.value = true;
}

// ---------- 展示工具 ----------
function formatMoney(value: number | null | undefined) {
  if (value === null || value === undefined) return '-';
  return `¥${value.toFixed(2)}`;
}

function formatRate(value: number | null | undefined) {
  if (value === null || value === undefined) return '-';
  return `${(value * 100).toFixed(0)}%`;
}

onMounted(async () => {
  const [sites, filterDic, capabilities] = await Promise.allSettled([
    getSourcingSites(),
    getSourcingFilters(),
    getSourcingCapabilities(),
  ]);
  if (sites.status === 'fulfilled') {
    siteOptions.value = sites.value.sites.map((item) => ({
      value: item.code,
      text: `${item.label} · ${item.region}`,
    }));
    site.value = sites.value.defaultSite;
  }
  if (filterDic.status === 'fulfilled') {
    filterOptions.value = filterDic.value.filters.map((item) => ({
      value: item.code,
      text: item.label,
    }));
  }
  if (capabilities.status === 'fulfilled') {
    mockMode.value = capabilities.value.mock;
  }
});
</script>

<template>
  <PageContainer>
    <div class="sourcing">
      <aside class="sourcing__aside">
        <div class="sourcing__aside-title">类目</div>
        <el-tree
          ref="treeRef"
          :key="site"
          class="sourcing__tree"
          :props="treeProps"
          :load="loadCategoryNode"
          lazy
          node-key="categoryId"
          highlight-current
          :expand-on-click-node="false"
          @node-click="handleCategoryClick"
        />
      </aside>

      <section class="sourcing__main">
        <div class="sourcing__bar">
          <Input
            v-model="keyword"
            class="sourcing__keyword"
            mode="search"
            placeholder="输入关键词搜索商品"
            @enter="search"
            @search="search"
          />
          <Button type="primary" icon="Search" :confirm="false" :loading="loading" @click="search">
            搜索
          </Button>
          <Button icon="Picture" :confirm="false" @click="imageVisible = true">图片搜索</Button>
          <Button icon="Download" :confirm="false" :disabled="!items.length" @click="saveCurrentResults">采集当前结果</Button>
          <Button icon="List" :confirm="false" @click="openCollectionRecords">采集记录</Button>
          <Button icon="MagicStick" :confirm="false" @click="router.push('/sourcing/miaoshou-temu-full')">AI 上架工作台</Button>
          <Button icon="Goods" :confirm="false" @click="router.push('/sourcing/temu-drafts')">Temu 刊登草稿</Button>
          <Button icon="Shop" :confirm="false" @click="router.push('/shops')">Temu 店铺</Button>
          <Button icon="Timer" :confirm="false" @click="openCollections">定时采集</Button>
          <div class="sourcing__bar-right">
            <Select
              v-model="site"
              class="sourcing__site"
              :options="siteOptions"
              :clearable="false"
              @change="handleSiteChange"
            />
            <Select
              v-model="sortKey"
              class="sourcing__sort"
              :options="sortOptions"
              :clearable="false"
              @change="handleSortChange"
            />
            <el-tag v-if="mockMode" size="small" type="info">Mock 数据</el-tag>
          </div>
        </div>

        <div class="sourcing__filters">
          <el-checkbox-group v-model="filters" size="small" @change="handleFilterChange">
            <el-checkbox-button v-for="item in filterOptions" :key="item.value" :value="item.value">
              {{ item.text }}
            </el-checkbox-button>
          </el-checkbox-group>
          <div class="sourcing__price">
            <InputNumber
              v-model="priceStart"
              class="sourcing__price-input"
              mode="money"
              :min="0"
              :rules-enabled="false"
              placeholder="批发价下限"
              @change="handleFilterChange"
            />
            <span class="sourcing__price-sep">—</span>
            <InputNumber
              v-model="priceEnd"
              class="sourcing__price-input"
              mode="money"
              :min="0"
              :rules-enabled="false"
              placeholder="批发价上限"
              @change="handleFilterChange"
            />
          </div>
        </div>

        <div v-if="activeCategory || mode !== 'keyword'" class="sourcing__current">
          <el-tag v-if="activeCategory" closable @close="clearCategory">
            类目：{{ activeCategory.name }}
          </el-tag>
          <el-tag v-if="mode === 'image'" closable type="success" @close="resetToKeyword">
            图片搜索
          </el-tag>
          <el-tag v-if="mode === 'seller'" closable type="success" @close="resetToKeyword">
            店铺：{{ sellerOpenId }}
          </el-tag>
        </div>

        <el-alert
          v-if="resultNote"
          class="sourcing__note"
          :title="resultNote"
          type="info"
          :closable="false"
          show-icon
        />

        <div v-loading="loading && items.length > 0" class="sourcing__result">
          <div v-if="items.length" class="sourcing__grid">
            <div
              v-for="item in items"
              :key="item.offerId"
              class="product-card"
              @click="openDetail(item)"
            >
              <div class="product-card__image">
                <el-image :src="item.imageUrl ?? ''" fit="cover" lazy>
                  <template #error><div class="product-card__image-empty">无图</div></template>
                  <template #placeholder><div class="product-card__image-empty">加载中</div></template>
                </el-image>
              </div>
              <div class="product-card__body">
                <div class="product-card__title" :title="item.title">{{ item.title }}</div>
                <div class="product-card__price">
                  <span class="product-card__price-main">{{ formatMoney(item.price.price) }}</span>
                  <span v-if="item.price.consignPrice !== null" class="product-card__price-sub">
                    代发 {{ formatMoney(item.price.consignPrice) }}
                  </span>
                </div>
                <div class="product-card__meta">
                  <span>月销 {{ item.monthSold ?? '-' }}</span>
                  <span>复购 {{ formatRate(item.repurchaseRate) }}</span>
                </div>
                <div class="product-card__tags">
                  <el-tag v-if="item.isSelection" size="small">严选</el-tag>
                  <el-tag v-if="item.isOnePsale" size="small" type="success">代发</el-tag>
                  <el-tag v-if="item.shippingTimeGuarantee" size="small" type="info">
                    {{ item.shippingTimeGuarantee }}
                  </el-tag>
                  <span class="product-card__moq">起订 {{ item.minOrderQuantity ?? '-' }}</span>
                </div>
              </div>
            </div>
          </div>
          <el-empty v-else-if="!loading" :description="emptyText" />

          <div v-if="items.length" class="sourcing__more">
            <span class="sourcing__count">已加载 {{ items.length }} 条</span>
            <Button v-if="hasMore" :confirm="false" :loading="loading" @click="loadMore">
              加载更多
            </Button>
          </div>
        </div>
      </section>
    </div>

    <ImageSearchDialog v-model:visible="imageVisible" @submit="handleImageSubmit" />
    <el-dialog v-model="recordsVisible" title="1688 采集记录" width="980px" destroy-on-close>
      <div class="records-toolbar">
        <span class="records-hint">支持导入 1688 采购助手导出的商品表：表头需含「商品标题」，以及「商品链接」或「商品 ID」；按商品 ID 去重更新</span>
        <el-upload
          :show-file-list="false"
          accept=".xlsx"
          :http-request="(options: any) => importExcel(options.file as File)"
        >
          <el-button size="small" :loading="importing">Excel 导入</el-button>
        </el-upload>
      </div>
      <el-table :data="collectedProducts" v-loading="recordsLoading" row-key="id" size="small">
        <el-table-column label="商品" min-width="300">
          <template #default="scope">
            <div class="collected-product">
              <el-image v-if="scope.row.imageUrl" :src="scope.row.imageUrl" fit="cover" />
              <div class="collected-product__title">{{ scope.row.title }}</div>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="offerId" label="商品 ID" width="140" />
        <el-table-column label="批发价" width="110">
          <template #default="scope">{{ formatMoney(scope.row.productData?.price?.price) }}</template>
        </el-table-column>
        <el-table-column prop="productData.minOrderQuantity" label="起订量" width="90" />
        <el-table-column label="采集方式" width="100">
          <template #default="scope">{{ sourceLabel(scope.row.source) }}</template>
        </el-table-column>
        <el-table-column prop="collectedAt" label="采集时间" min-width="170" />
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="scope">
            <el-button link type="primary" @click="openTemuShopPicker(scope.row.id)">转为 Temu 草稿</el-button>
            <el-button link type="primary" @click="openCollectedProduct(scope.row.detailUrl)">打开商品</el-button>
            <el-button link type="danger" @click="removeCollectedRecord(scope.row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!recordsLoading && !collectedProducts.length" description="还没有采集记录。先搜索商品并点击“采集当前结果”保存。" />
      <div class="records-pagination">
        <span>共 {{ recordsTotal }} 条，按商品 ID 去重更新</span>
        <el-pagination
          v-if="recordsTotal > recordsPageSize"
          v-model:current-page="recordsPage"
          :page-size="recordsPageSize"
          :total="recordsTotal"
          layout="prev, pager, next, jumper"
          @current-change="loadCollectionRecords"
        />
      </div>
    </el-dialog>
    <el-dialog v-model="shopPickerVisible" title="选择 Temu 店铺" width="520px" destroy-on-close>
      <el-select v-model="selectedTemuShopId" style="width: 100%" placeholder="选择目标店铺">
        <el-option v-for="shop in draftShopOptions" :key="shop.id" :label="`${shop.name} · ${shop.region}`" :value="shop.id" />
      </el-select>
      <template #footer>
        <el-button @click="shopPickerVisible = false">取消</el-button>
        <el-button type="primary" :loading="draftCreating" @click="createTemuDraftFromSource">创建草稿</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="collectionVisible" title="1688 定时采集" width="760px" destroy-on-close>
      <div class="collection-form">
        <el-input v-model="ruleName" placeholder="规则名称" />
        <el-input v-model="ruleKeyword" placeholder="搜索关键词" />
        <el-input-number v-model="ruleInterval" :min="15" :max="10080" />
        <Button :confirm="false" @click="addCollectionRule">添加规则</Button>
      </div>
      <el-table :data="collectionRules" size="small">
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="keyword" label="关键词" />
        <el-table-column prop="intervalMinutes" label="间隔（分钟）" width="130" />
        <el-table-column prop="lastStatus" label="上次状态" width="100" />
        <el-table-column label="操作" width="100"><template #default="scope"><el-button link @click="toggleCollectionRule(scope.row)">{{ scope.row.isActive ? '暂停' : '启用' }}</el-button></template></el-table-column>
      </el-table>
      <el-table :data="collectionRuns" size="small" class="collection-runs">
        <el-table-column prop="createdAt" label="执行时间" min-width="170" />
        <el-table-column prop="source" label="来源" width="90" />
        <el-table-column prop="status" label="状态" width="90" />
        <el-table-column prop="savedCount" label="保存数" width="90" />
        <el-table-column prop="errorMessage" label="错误" />
      </el-table>
    </el-dialog>
    <DetailDrawer
      v-model:visible="detailVisible"
      :offer-id="detailOfferId"
      :country="site"
      @seller="handleSellerSearch"
    />
  </PageContainer>
</template>

<style scoped>
.sourcing {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.sourcing__aside {
  width: 200px;
  flex: 0 0 200px;
  border: 1px solid var(--color-border-light);
  border-radius: 4px;
  padding: 12px 8px;
  max-height: calc(100vh - 180px);
  overflow-y: auto;
}
.sourcing__aside-title {
  padding: 0 8px 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
}
.sourcing__tree {
  font-size: 13px;
}
.sourcing__main {
  flex: 1;
  min-width: 0;
}
.sourcing__bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sourcing__keyword {
  width: 320px;
  flex: 0 0 320px;
}
.sourcing__bar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.sourcing__site {
  width: 200px;
}
.sourcing__sort {
  width: 160px;
}
.sourcing__filters {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.sourcing__price {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sourcing__price-input {
  width: 130px;
}
.sourcing__price-sep {
  color: var(--color-text-secondary);
}
.sourcing__current {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.sourcing__note {
  margin-top: 12px;
}
.sourcing__result {
  margin-top: 16px;
  min-height: 240px;
}
.sourcing__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 16px;
}
.sourcing__more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 20px 0 4px;
}
.sourcing__count {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.collection-form {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}
.collection-runs { margin-top: 18px; }
.collected-product { display: flex; align-items: center; gap: 10px; }
.collected-product :deep(.el-image) { width: 48px; height: 48px; flex: 0 0 48px; border-radius: 4px; background: #f5f7fa; }
.collected-product__title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 18px; }
.records-pagination { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 16px; color: var(--color-text-secondary); font-size: 12px; }

.records-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.records-hint { font-size: 12px; color: var(--color-text-secondary); line-height: 1.5; }

.product-card {
  border: 1px solid var(--color-border-light);
  border-radius: 4px;
  overflow: hidden;
  cursor: pointer;
  transition: box-shadow 0.2s, border-color 0.2s;
  background: #fff;
}
.product-card:hover {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-md);
}
.product-card__image {
  width: 100%;
  aspect-ratio: 1 / 1;
  background: #f5f7fa;
}
.product-card__image :deep(.el-image) {
  width: 100%;
  height: 100%;
}
.product-card__image-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.product-card__body {
  padding: 10px;
}
.product-card__title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 36px;
  font-size: 13px;
  line-height: 18px;
  color: var(--color-text-primary);
}
.product-card__price {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 8px;
}
.product-card__price-main {
  font-size: 16px;
  font-weight: 600;
  color: var(--color-danger);
}
.product-card__price-sub {
  font-size: 12px;
  color: var(--color-text-regular);
}
.product-card__meta {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.product-card__tags {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
  min-height: 22px;
  flex-wrap: wrap;
}
.product-card__moq {
  font-size: 12px;
  color: var(--color-text-secondary);
}
</style>
