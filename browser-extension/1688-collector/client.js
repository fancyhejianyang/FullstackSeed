/**
 * 采集端身份（多浏览器支持）。
 *
 * Edge 与 Chrome 各自安装同一份插件，配置存在各自的 chrome.storage.local 里，
 * 互不影响。这里负责识别「我是哪个浏览器」并生成一次性写入的稳定设备标识，
 * 上报时带给后端，货源库里就能看出某条记录是谁采的。
 */
const FS1688 = (() => {
  const detectBrowser = () => {
    const ua = navigator.userAgent || '';
    if (/Edg\//.test(ua)) return 'Edge';
    if (/OPR\/|Opera/.test(ua)) return 'Opera';
    if (/Brave/.test(ua)) return 'Brave';
    if (/360SE|360EE|QIHU/.test(ua)) return '360';
    if (/Firefox\//.test(ua)) return 'Firefox';
    if (/Chrome\//.test(ua)) return 'Chrome';
    if (/Safari\//.test(ua)) return 'Safari';
    return '浏览器';
  };

  const randomId = () => `fs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  /** 读取（必要时初始化）本浏览器的身份，不改动用户填的设备名 */
  const ensure = async () => {
    const stored = await chrome.storage.local.get(['clientId', 'deviceName', 'lastCollectAt']);
    let clientId = (stored.clientId || '').trim();
    if (!clientId) {
      clientId = randomId();
      await chrome.storage.local.set({ clientId });
    }
    const browser = detectBrowser();
    const deviceName = (stored.deviceName || '').trim() || `${browser} 采集器`;
    return { browser, clientId, deviceName, lastCollectAt: stored.lastCollectAt || null };
  };

  /** 上报用的元信息：字段与后端 Ali1688CollectorClientDto 对齐 */
  const payload = async () => {
    const client = await ensure();
    return {
      browser: client.browser,
      deviceName: client.deviceName,
      clientId: client.clientId,
      extensionVersion: chrome.runtime.getManifest().version,
    };
  };

  /** 「Edge · 办公室电脑」；设备名就是默认值时只显示浏览器 */
  const describe = (client) => {
    if (!client) return '未识别';
    if (!client.deviceName || client.deviceName === `${client.browser} 采集器`) return client.browser;
    return `${client.browser} · ${client.deviceName}`;
  };

  const markCollected = () => chrome.storage.local.set({ lastCollectAt: new Date().toISOString() });

  return { detectBrowser, ensure, payload, describe, markCollected };
})();
