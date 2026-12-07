import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageConfigService } from './storage-config.service';

/**
 * 公网前缀必须有唯一来源。
 *
 * 曾经是「文件覆盖环境变量」：storage-config.json 写过一次就永久压住 .env，
 * 表现是「改了 .env、重启了，妙手抓图还是旧域名」。这里锁住新规则：
 * 环境变量 > 文件 > 空，并保留来源标记便于排障。
 */
describe('StorageConfigService 公网前缀优先级', () => {
  const originalCwd = process.cwd();
  let workDir = '';

  beforeAll(async () => {
    workDir = await fs.mkdtemp(join(tmpdir(), 'fss-storage-'));
    await fs.mkdir(join(workDir, 'storage'), { recursive: true });
    await fs.writeFile(
      join(workDir, 'storage', 'storage-config.json'),
      JSON.stringify({
        enabled: false,
        provider: 'local',
        publicBaseUrl: 'https://stale-tunnel.example',
      }),
      'utf8',
    );
    process.chdir(workDir);
  });

  afterAll(async () => {
    process.chdir(originalCwd);
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const serviceWithEnv = (value?: string) =>
    new StorageConfigService({
      get: (key: string, fallback?: string) =>
        key === 'UPLOAD_PUBLIC_BASE_URL' ? (value ?? fallback) : fallback,
    } as never);

  it('.env 有值时以它为准，文件里的旧地址被忽略', async () => {
    const service = serviceWithEnv('https://domain.example');
    const config = await service.getConfig();
    expect(config.publicBaseUrl).toBe('https://domain.example');
    await expect(service.getPublicBaseUrlSource()).resolves.toBe('env');
  });

  it('没有环境变量时才回退到文件', async () => {
    const service = serviceWithEnv();
    const config = await service.getConfig();
    expect(config.publicBaseUrl).toBe('https://stale-tunnel.example');
    await expect(service.getPublicBaseUrlSource()).resolves.toBe('file');
  });

  it('尾部斜杠会被去掉，避免拼出双斜杠地址', async () => {
    const service = serviceWithEnv('https://domain.example///');
    const config = await service.getConfig();
    expect(config.publicBaseUrl).toBe('https://domain.example');
  });
});
