<template>
  <div class="page-container">
    <div class="page-header">
      <div><h2>1688 浏览器采集</h2><p>从 1688 官方网站当前打开的商品页或搜索结果页采集到货源库</p></div>
      <el-button type="primary" @click="load">刷新记录</el-button>
    </div>

    <el-card class="setup-card" shadow="never">
      <template #header><div class="card-title"><span>浏览器插件连接</span><el-tag type="info">仅采集写入权限</el-tag></div></template>
      <div class="setup-row">
        <el-input v-model="tokenName" placeholder="插件名称，例如 Edge 工作电脑" maxlength="80" />
        <el-button type="primary" :loading="creating" @click="makeToken()">生成插件令牌</el-button>
        <el-button @click="downloadExtension">下载浏览器插件</el-button>
      </div>
      <div class="quick-row">
        <el-button size="small" :loading="creating" @click="makeToken('Edge 采集器')">为 Edge 生成令牌</el-button>
        <el-button size="small" :loading="creating" @click="makeToken('Chrome 采集器')">为 Chrome 生成令牌</el-button>
        <span class="hint">两个浏览器可共用同一个令牌，也可以各生成一个以便区分来源</span>
      </div>
      <div class="guide">安装后，在插件设置中填写 FullstackSeed 地址和令牌；登录 1688 并打开商品页或搜索结果页，再点击“采集当前页”。</div>
      <el-alert v-if="newToken" type="warning" :closable="false" show-icon class="new-token">
        <template #title>新令牌只显示这一次，请立即复制并粘贴到插件设置</template>
        <div class="token-line"><code>{{ newToken }}</code><el-button size="small" @click="copyToken">复制令牌</el-button></div>
      </el-alert>
      <el-table :data="tokens" size="small" class="token-table">
        <el-table-column prop="name" label="插件名称" min-width="160" />
        <el-table-column prop="tokenPrefix" label="令牌前缀" width="150" />
        <el-table-column label="状态" width="90"><template #default="{ row }"><el-tag :type="row.isActive ? 'success' : 'info'">{{ row.isActive ? '有效' : '已停用' }}</el-tag></template></el-table-column>
        <el-table-column label="最近使用" min-width="170">
          <template #default="{ row }">{{ row.lastUsedAt ? new Date(row.lastUsedAt).toLocaleString('zh-CN', { hour12: false }) : '未使用' }}</template>
        </el-table-column>
        <el-table-column label="最近来源" min-width="150"><template #default="{ row }">{{ row.lastClient || '—' }}</template></el-table-column>
        <el-table-column prop="expiresAt" label="过期时间" min-width="170" />
        <el-table-column label="操作" width="90"><template #default="{ row }"><el-button v-if="row.isActive" link type="danger" @click="disableToken(row)">停用</el-button></template></el-table-column>
      </el-table>
      <p class="hint multi">Edge 与 Chrome 各装一份插件即可同时采集；同一件商品被两个浏览器采集时会自动合并资料，不会互相覆盖。</p>
    </el-card>

    <el-card shadow="never" class="records-card">
      <template #header><div class="card-title"><span>已采集商品（{{ total }}）</span><div class="actions"><el-select v-model="shopId" placeholder="选择 Temu 店铺" clearable style="width: 220px"><el-option v-for="shop in shops" :key="shop.id" :label="shop.name" :value="shop.id" /></el-select><el-button type="primary" :disabled="!shopId" @click="convertSelected">生成 Temu 草稿</el-button></div></div></template>
      <el-table :data="rows" v-loading="loading" @selection-change="selected = $event">
        <el-table-column type="selection" width="48" />
        <el-table-column label="商品" min-width="360"><template #default="{ row }"><div class="product"><el-image v-if="row.imageUrl" :src="row.imageUrl" fit="cover" /><div><a :href="row.detailUrl" target="_blank" rel="noreferrer">{{ row.title || row.offerId }}</a><small>Offer ID：{{ row.offerId }}</small></div></div></template></el-table-column>
        <el-table-column prop="source" label="来源" width="200"><template #default="{ row }">{{ row.source === 'browser_extension' ? `1688 浏览器插件${row.client ? ` · ${row.client}` : ''}` : row.source }}</template></el-table-column>
        <el-table-column prop="collectedAt" label="采集时间" min-width="180" />
        <el-table-column label="操作" width="100"><template #default="{ row }"><el-button link type="primary" @click="convertOne(row)">转 Temu 草稿</el-button></template></el-table-column>
      </el-table>
      <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" layout="total, prev, pager, next, sizes" @change="load" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createAli1688BrowserToken, listAli1688BrowserTokens, listCollectedSourcingProducts, listTemuShops, createTemuListingDraft, revokeAli1688BrowserToken } from '@/api/sourcing';
import type { Ali1688BrowserTokenInfo, TemuShopOption } from '@/api/sourcing';

type Collected = { id: number; offerId: string; title: string; imageUrl: string | null; detailUrl: string; collectedAt: string; source: string; client?: string | null };
const rows = ref<Collected[]>([]), tokens = ref<Ali1688BrowserTokenInfo[]>([]), shops = ref<TemuShopOption[]>([]), selected = ref<Collected[]>([]);
const total = ref(0), page = ref(1), pageSize = ref(20), loading = ref(false), creating = ref(false), tokenName = ref('FullstackSeed 1688 采集器'), newToken = ref(''), shopId = ref<number>();
async function load() { loading.value = true; try { const [products, tokenList, shopList] = await Promise.all([listCollectedSourcingProducts({ page: page.value, pageSize: pageSize.value }), listAli1688BrowserTokens(), listTemuShops()]); rows.value = products.list; total.value = products.total; tokens.value = tokenList; shops.value = shopList.filter((s) => s.channel.toLowerCase() === 'temu' && s.isEnabled); } finally { loading.value = false; } }
async function makeToken(name?: string) { creating.value = true; try { const result = await createAli1688BrowserToken((name ?? tokenName.value).trim() || '1688采集器'); newToken.value = result.token; await load(); } finally { creating.value = false; } }
async function copyToken() { await navigator.clipboard.writeText(newToken.value); ElMessage.success('已复制令牌'); }
async function disableToken(row: Ali1688BrowserTokenInfo) { await ElMessageBox.confirm(`停用“${row.name}”？已配置此令牌的插件将无法继续回传。`, '停用采集令牌'); await revokeAli1688BrowserToken(row.id); await load(); }
async function convertOne(row: Collected) { if (!shopId.value) { ElMessage.warning('请先选择 Temu 店铺'); return; } await createTemuListingDraft({ sourceProductId: row.id, shopId: shopId.value }); ElMessage.success('已生成 Temu 刊登草稿'); }
async function convertSelected() { for (const row of selected.value) await convertOne(row); }
function downloadExtension() { window.open('/downloads/fullstackseed-1688-collector.zip', '_blank'); }
onMounted(load);
</script>

<style scoped>
.page-container{display:flex;flex-direction:column;gap:16px}.page-header,.card-title,.actions,.setup-row,.quick-row,.token-line,.product{display:flex;align-items:center}.page-header,.card-title{justify-content:space-between}.page-header h2{margin:0}.page-header p,.guide,.hint{color:var(--el-text-color-secondary);margin:8px 0 0}.setup-row{gap:12px;max-width:760px}.quick-row{gap:10px;flex-wrap:wrap;margin-top:10px}.quick-row .hint{margin:0 0 0 4px;font-size:12px}.multi{margin:10px 0 0;font-size:12px}.setup-row .el-input{max-width:360px}.guide{font-size:13px;margin:14px 0}.new-token{margin:12px 0}.token-line{gap:12px;margin-top:8px;flex-wrap:wrap}.token-line code{word-break:break-all}.token-table{margin-top:12px}.actions{gap:10px}.product{gap:12px}.product .el-image{width:56px;height:56px;flex:none}.product a{color:var(--el-color-primary);text-decoration:none}.product small{display:block;color:var(--el-text-color-secondary);margin-top:4px}.records-card .el-pagination{justify-content:flex-end;margin-top:16px}
</style>
