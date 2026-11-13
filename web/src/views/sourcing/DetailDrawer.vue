<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from '@/components/Button.vue';
import {
  getSourcingProductDetail,
  type SourcingProductDetail,
  type SourcingSiteCode,
} from '@/api/sourcing';

const props = defineProps<{
  offerId: number | null;
  country?: SourcingSiteCode;
}>();

const emit = defineEmits<{ seller: [sellerOpenId: string] }>();

const visible = defineModel<boolean>('visible', { required: true });

const loading = ref(false);
const detail = ref<SourcingProductDetail | null>(null);

watch([visible, () => props.offerId], async ([opened, offerId]) => {
  if (!opened || !offerId) return;
  detail.value = null;
  loading.value = true;
  try {
    detail.value = await getSourcingProductDetail({ offerId, country: props.country });
  } catch {
    detail.value = null;
  } finally {
    loading.value = false;
  }
});

const supplier = computed(() => detail.value?.supplier ?? null);
const skuList = computed(() => detail.value?.skuInfo ?? []);

function formatMoney(value: number | null | undefined) {
  if (value === null || value === undefined) return '-';
  return `¥${value.toFixed(2)}`;
}

function formatRate(value: number | null | undefined) {
  if (value === null || value === undefined) return '-';
  return `${(value * 100).toFixed(0)}%`;
}

function formatCount(value: number | null | undefined, unit: string) {
  if (value === null || value === undefined) return '-';
  return `${value}${unit}`;
}

function openDetailPage() {
  if (!detail.value?.detailUrl) return;
  window.open(detail.value.detailUrl, '_blank', 'noopener');
}

function searchSeller() {
  const openId = detail.value?.seller.openId;
  if (!openId) return;
  visible.value = false;
  emit('seller', openId);
}
</script>

<template>
  <el-drawer v-model="visible" title="商品详情" size="620px" append-to-body destroy-on-close>
    <div v-loading="loading" class="sourcing-detail">
      <template v-if="detail">
        <div class="sourcing-detail__head">
          <el-image
            v-if="detail.imageUrl"
            class="sourcing-detail__image"
            :src="detail.imageUrl"
            fit="cover"
            :preview-src-list="[detail.imageUrl]"
            preview-teleported
          >
            <template #error><div class="sourcing-detail__image-empty">无图</div></template>
          </el-image>
          <div v-else class="sourcing-detail__image sourcing-detail__image-empty">无图</div>
          <div class="sourcing-detail__summary">
            <div class="sourcing-detail__title">{{ detail.title || '未命名商品' }}</div>
            <div v-if="detail.titleTrans" class="sourcing-detail__subtitle">
              {{ detail.titleTrans }}
            </div>
            <div class="sourcing-detail__prices">
              <span class="sourcing-detail__price">{{ formatMoney(detail.price.price) }}</span>
              <span v-if="detail.price.consignPrice !== null" class="sourcing-detail__consign">
                代发 {{ formatMoney(detail.price.consignPrice) }}
              </span>
              <span v-if="detail.price.promotionPrice !== null" class="sourcing-detail__consign">
                促销 {{ formatMoney(detail.price.promotionPrice) }}
              </span>
            </div>
            <div class="sourcing-detail__tags">
              <el-tag v-if="detail.isSelection" size="small">1688 严选</el-tag>
              <el-tag v-if="detail.isOnePsale" size="small" type="success">一件代发</el-tag>
              <el-tag v-if="detail.shippingTimeGuarantee" size="small" type="info">
                {{ detail.shippingTimeGuarantee }} 发货
              </el-tag>
              <span class="sourcing-detail__offer">offerId {{ detail.offerId }}</span>
            </div>
          </div>
        </div>

        <el-descriptions class="descriptions-label-nowrap" :column="2" border size="small">
          <el-descriptions-item label="月销">
            {{ formatCount(detail.monthSold, ' 件') }}
          </el-descriptions-item>
          <el-descriptions-item label="复购率">
            {{ formatRate(detail.repurchaseRate) }}
          </el-descriptions-item>
          <el-descriptions-item label="起订量">
            {{ formatCount(detail.minOrderQuantity, ' 件') }}
          </el-descriptions-item>
          <el-descriptions-item label="交易分">
            {{ detail.tradeScore ?? '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="卖家 ID">
            {{ detail.seller.openId || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="服务分">
            {{ detail.seller.serviceScore ?? '-' }}
          </el-descriptions-item>
        </el-descriptions>

        <div class="sourcing-detail__section">供应商</div>
        <el-descriptions v-if="supplier" class="descriptions-label-nowrap" :column="1" border size="small">
          <el-descriptions-item label="公司名称">
            {{ supplier.companyName || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="所在地">
            {{ supplier.location || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="工厂">
            {{ supplier.isFactory ? '是' : '否' }}
          </el-descriptions-item>
        </el-descriptions>
        <div v-else class="sourcing-detail__empty">暂无供应商信息</div>

        <div class="sourcing-detail__section">SKU（{{ skuList.length }}）</div>
        <el-table v-if="skuList.length" :data="skuList" size="small" border>
          <el-table-column prop="specAttrs" label="规格" min-width="160" show-overflow-tooltip />
          <el-table-column prop="price" label="价格" width="100" />
          <el-table-column prop="amountOnSale" label="库存" width="100" />
        </el-table>
        <div v-else class="sourcing-detail__empty">暂无 SKU 信息</div>

        <template v-if="detail.description">
          <div class="sourcing-detail__section">商品描述</div>
          <div class="sourcing-detail__description">{{ detail.description }}</div>
        </template>
      </template>
      <el-empty v-else-if="!loading" description="未获取到商品详情" />
    </div>

    <template #footer>
      <div class="sourcing-detail__footer">
        <Button :confirm="false" :disabled="!detail?.seller.openId" @click="searchSeller">
          查看该店铺商品
        </Button>
        <Button type="primary" :confirm="false" :disabled="!detail?.detailUrl" @click="openDetailPage">
          打开 1688 商品页
        </Button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.sourcing-detail {
  min-height: 200px;
}
.sourcing-detail__head {
  display: flex;
  gap: 16px;
  margin-bottom: 16px;
}
.sourcing-detail__image {
  width: 140px;
  height: 140px;
  flex: 0 0 140px;
  border-radius: 4px;
  overflow: hidden;
  background: #f5f7fa;
}
.sourcing-detail__image-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-secondary);
  font-size: 12px;
}
.sourcing-detail__summary {
  flex: 1;
  min-width: 0;
}
.sourcing-detail__title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--color-text-primary);
}
.sourcing-detail__subtitle {
  margin-top: 4px;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.sourcing-detail__prices {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-top: 8px;
}
.sourcing-detail__price {
  font-size: 20px;
  font-weight: 600;
  color: var(--color-danger);
}
.sourcing-detail__consign {
  font-size: 12px;
  color: var(--color-text-regular);
}
.sourcing-detail__tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
.sourcing-detail__offer {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.sourcing-detail__section {
  margin: 20px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
}
.sourcing-detail__description {
  padding: 10px 12px;
  border: 1px solid var(--color-border-light);
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-regular);
  white-space: pre-wrap;
  max-height: 220px;
  overflow-y: auto;
}
.sourcing-detail__empty {
  font-size: 13px;
  color: var(--color-text-secondary);
}
.sourcing-detail__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
