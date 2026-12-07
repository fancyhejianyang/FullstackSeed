import { reactive } from 'vue';

/**
 * 把本站图片地址收敛到「当前站点」再显示。
 *
 * 生成图落盘时存的是绝对地址，可能来自当时的临时公网隧道（*.trycloudflare.com）。
 * 隧道一重启域名就换，旧地址直接打不开；就算没换，跨域取图也会被后端的
 * `Cross-Origin-Resource-Policy: same-origin` 拦掉（页面在 localhost，图在隧道域名）。
 * 所有 /uploads/ 资源都改走当前站点，由 vite 代理直连后端：同源、秒开、隧道换了也不受影响。
 * 写入妙手时用的仍是原始绝对地址（那边需要公网可达）。
 */
export function toSiteUrl(url: string): string {
  const value = String(url ?? '').trim();
  if (!value) return '';
  const at = value.indexOf('/uploads/');
  if (at < 0) return value;
  return `${window.location.origin}${value.slice(at)}`;
}

/**
 * 图床偶发失败的兜底：同一个地址失败后自动带上 `_retry=n` 重新拉一次。
 *
 * Temu / 1688 的图片 CDN 会偶发限流或超时，表现为「采集图 6 张只显示第 1 张」。
 * 加查询参数既能破掉浏览器的失败缓存，也不影响 CDN 取图（多余参数会被忽略）。
 * 自动重试两次仍失败，才交给界面显示「点此重试」，让用户能区分「没采到图」和「加载失败」。
 */
export function useImageRetry(maxRetry = 2) {
  const attempts = reactive(new Map<string, number>());

  /** 实际下发的地址：重试时带上计数参数，到上限后停在最后一档，避免无限重拉 */
  function srcOf(url: string): string {
    const site = toSiteUrl(url);
    const count = Math.min(attempts.get(url) ?? 0, maxRetry);
    if (!count) return site;
    const separator = site.includes('?') ? '&' : '?';
    return `${site}${separator}_retry=${count}`;
  }

  /** 已自动重试到上限，界面该显示失败占位了 */
  function failed(url: string): boolean {
    return (attempts.get(url) ?? 0) > maxRetry;
  }

  function onError(url: string) {
    attempts.set(url, (attempts.get(url) ?? 0) + 1);
  }

  function retry(url: string) {
    attempts.set(url, 0);
  }

  return { srcOf, failed, onError, retry };
}
