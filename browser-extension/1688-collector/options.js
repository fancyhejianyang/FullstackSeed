const baseUrl = document.getElementById('baseUrl');
const tokenInput = document.getElementById('token');
const state = document.getElementById('state');
chrome.storage.local.get(['baseUrl', 'collectorToken'], (data) => {
  baseUrl.value = data.baseUrl || 'http://localhost:4000';
  tokenInput.value = data.collectorToken || '';
});
document.getElementById('save').addEventListener('click', async () => {
  const url = baseUrl.value.trim().replace(/\/+$/, '');
  const token = tokenInput.value.trim();
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('地址需要以 http:// 或 https:// 开头');
    if (!token) throw new Error('请粘贴采集插件令牌');
    const origin = `${parsed.protocol}//${parsed.host}/*`;
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) throw new Error('需要允许插件连接此 FullstackSeed 地址');
    await chrome.storage.local.set({ baseUrl: url, collectorToken: token });
    state.textContent = '设置已保存';
  } catch (error) { state.textContent = error.message || '保存失败'; }
});
