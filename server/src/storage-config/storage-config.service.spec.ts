import { StorageConfigService } from './storage-config.service';

/**
 * 写入妙手之前，本地 /uploads 图片必须换成「当前公网前缀」。
 *
 * 生成图落盘时记的是当时的绝对地址，临时隧道（*.trycloudflare.com）换一次域名，
 * 这批图在妙手那边就抓不到了；这里锁住重写规则，避免又被写回绝对地址。
 */
describe('StorageConfigService.toPublicUrls', () => {
  const service = new StorageConfigService({ get: (_key: string, fallback?: string) => fallback } as never);

  it('旧隧道域名换成本站当前公网前缀', async () => {
    const [url] = await service.toPublicUrls([
      'https://old-dead-tunnel.trycloudflare.com/uploads/ai-materials/a.png',
    ]);
    expect(url).toMatch(/\/uploads\/ai-materials\/a\.png$/);
    expect(url).not.toContain('old-dead-tunnel');
  });

  it('相对地址也能补成完整公网地址', async () => {
    const [url] = await service.toPublicUrls(['/uploads/ai-materials/b.png']);
    expect(url).toMatch(/^https?:\/\//);
    expect(url).toMatch(/\/uploads\/ai-materials\/b\.png$/);
  });

  it('非本站资源（妙手图床 / Temu CDN）原样返回', async () => {
    const input = ['https://img.kwcdn.com/product/fancy/x.jpg'];
    await expect(service.toPublicUrls(input)).resolves.toEqual(input);
  });

  it('空数组与空值不会造出脏地址', async () => {
    await expect(service.toPublicUrls([])).resolves.toEqual([]);
    const [url] = await service.toPublicUrls(['']);
    expect(url).toBe('');
  });
});
