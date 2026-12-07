const baseUrl = document.getElementById('baseUrl');
const tokenInput = document.getElementById('token');
const deviceInput = document.getElementById('deviceName');
const browserLine = document.getElementById('browser');
const state = document.getElementById('state');

(async () => {
  const client = await FS1688.ensure();
  browserLine.textContent = `当前浏览器：${FS1688.describe(client)}`;
  deviceInput.value = client.deviceName === `${client.browser} 采集器` ? '' : client.deviceName;
  const data = await chrome.storage.local.get(['baseUrl', 'collectorToken', 'baseUrlSource']);
  baseUrl.value = data.baseUrl || 'http://localhost:4000';
  tokenInput.value = data.collectorToken || '';
  if (data.baseUrlSource === 'auto' && data.baseUrl) {
    state.textContent = '地址由后台页面自动识别；后端换地址后，打开一次后台页面再点插件即可刷新';
  }
})();

function readForm() {
  const url = baseUrl.value.trim().replace(/\/+$/, '');
  const token = tokenInput.value.trim();
  if (!url) throw new Error('请填写 FullstackSeed 地址');
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('地址格式不正确，需要以 http:// 或 https:// 开头'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('地址需要以 http:// 或 https:// 开头');
  if (!token) throw new Error('请粘贴采集插件令牌');
  return { url, parsed, token };
}

document.getElementById('save').addEventListener('click', async () => {
  try {
    const { url, parsed, token } = readForm();
    const origin = `${parsed.protocol}//${parsed.host}/*`;
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) throw new Error('需要允许插件连接此 FullstackSeed 地址');
    const deviceName = deviceInput.value.trim();
    const client = await FS1688.ensure();
    await chrome.storage.local.set({
      baseUrl: url,
      collectorToken: token,
      baseUrlSource: 'manual',
      deviceName: deviceName || `${client.browser} 采集器`,
    });
    browserLine.textContent = `当前浏览器：${FS1688.describe({ ...client, deviceName: deviceName || `${client.browser} 采集器` })}`;
    state.textContent = '设置已保存';
  } catch (error) { state.textContent = error.message || '保存失败'; }
});

/** 只验连通性与令牌，不写数据；两个浏览器装好后各点一次确认都能连上 */
document.getElementById('test').addEventListener('click', async () => {
  const button = document.getElementById('test');
  button.disabled = true;
  state.textContent = '正在测试连接…';
  try {
    const { url, parsed, token } = readForm();
    // 未授权过该地址时先申请权限，否则 fetch 会被 CORS 挡掉
    const granted = await chrome.permissions.request({ origins: [`${parsed.protocol}//${parsed.host}/*`] }).catch(() => true);
    if (!granted) throw new Error('需要允许插件连接此 FullstackSeed 地址');
    const client = await FS1688.payload();
    // 设备名可能含中文，HTTP 头只允许 ASCII，所以走查询参数
    const label = encodeURIComponent(FS1688.describe(client));
    const response = await fetch(`${url}/api/channels/1688/collector/ping?client=${label}`, {
      headers: { 'x-1688-collector-token': token },
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) throw new Error('令牌无效或与当前地址不匹配（80 端口与 4000 端口是两套数据库）');
    if (!response.ok) throw new Error(payload.message || `连接失败（${response.status}）`);
    const data = payload.data || payload;
    state.textContent = `连接正常：令牌「${data.tokenName || '未命名'}」，服务器时间 ${new Date(data.serverTime).toLocaleString('zh-CN', { hour12: false })}`;
  } catch (error) {
    const raw = error?.message || '';
    state.textContent = /failed to fetch|networkerror|load failed/i.test(raw)
      ? '连不上该地址，请确认 FullstackSeed 后端已启动，且已允许插件访问该地址'
      : (raw || '连接失败');
  } finally { button.disabled = false; }
});
