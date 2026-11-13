const state = document.getElementById('state');
const collectButton = document.getElementById('collect');
const LEGACY_DEFAULT_URL = 'http://localhost';
const LOCAL_DEV_URL = 'http://localhost:4000';

document.getElementById('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// 1.0.0 的默认值是不带端口的 http://localhost，会落到 80 端口（Docker 那套环境）。
// 这里把遗留默认值一次性迁移到本地开发后端，避免令牌与后端环境错配导致 401。
async function loadConfig() {
  const config = await chrome.storage.local.get(['baseUrl', 'collectorToken']);
  let notice = '';
  const normalized = (config.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase();
  if (normalized === LEGACY_DEFAULT_URL) {
    await chrome.storage.local.set({ baseUrl: LOCAL_DEV_URL });
    config.baseUrl = LOCAL_DEV_URL;
    notice = `地址已从 ${LEGACY_DEFAULT_URL} 修正为 ${LOCAL_DEV_URL}`;
  }
  return { config, notice };
}

(async () => {
  const { notice } = await loadConfig();
  const client = await FS1688.ensure();
  const suffix = client.lastCollectAt
    ? `　上次采集 ${new Date(client.lastCollectAt).toLocaleString('zh-CN', { hour12: false })}`
    : '';
  state.textContent = notice || `本浏览器：${FS1688.describe(client)}${suffix}`;
})();

collectButton.addEventListener('click', async () => {
  collectButton.disabled = true;
  let target = '';
  try {
    const { config } = await loadConfig();
    target = config.baseUrl || '';
    if (!config.baseUrl || !config.collectorToken) throw new Error('请先完成插件设置');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https:\/\/(.*\.)?1688\.com\//i.test(tab.url || '')) throw new Error('请先在 1688 官方网站打开商品或搜索结果页');
    state.textContent = '正在读取当前页面…';
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extractor.js'] });
    const items = result?.result || [];
    if (!items.length) throw new Error('当前页面没有识别到商品。请打开商品详情或包含商品卡片的列表页。');
    state.textContent = `正在回传 ${items.length} 件商品…`;
    const client = await FS1688.payload();
    const response = await fetch(`${config.baseUrl}/api/channels/1688/collections/browser-import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-1688-collector-token': config.collectorToken,
      },
      body: JSON.stringify({ items, client }),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) throw new Error(`令牌与 ${target} 上的后端不匹配。请确认令牌是在同一个地址生成的（80 端口与 4000 端口是两套独立数据库）。`);
    if (response.status === 403) throw new Error('当前令牌没有采集写入权限，请重新生成插件令牌。');
    if (!response.ok || payload.success === false) throw new Error(payload.message || `回传失败（${response.status}）`);
    const data = payload.data || payload;
    await FS1688.markCollected();
    state.textContent = `完成：已保存 ${data.saved ?? items.length} 件商品（${client.browser}）`;
  } catch (error) {
    const raw = error?.message || '';
    state.textContent = /failed to fetch|networkerror|load failed/i.test(raw)
      ? `连不上 ${target || '后端'}，请确认该地址的 FullstackSeed 后端已启动。`
      : (raw || '采集失败');
  }
  finally { collectButton.disabled = false; }
});
