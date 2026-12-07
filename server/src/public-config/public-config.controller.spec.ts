import type { Request } from 'express';
import { PublicConfigController } from './public-config.controller';

const request = (host: string): Request =>
  ({ protocol: 'http', headers: { host } }) as unknown as Request;

const controllerWithEnv = (env: Record<string, unknown>) =>
  new PublicConfigController({
    get: (key: string, fallback?: unknown) =>
      key in env ? env[key] : fallback,
  } as never);

/**
 * 插件靠这个接口拿到「该连哪个后端」。推导错了，同事端的采集会全部打到 localhost，
 * 所以把三种真实访问方式都锁住。
 */
describe('PublicConfigController.apiBaseUrl', () => {
  it('经前端代理访问时，用 Host 的主机名 + 后端端口', () => {
    const controller = controllerWithEnv({ PORT: 4000 });
    const result = controller.getConfig(request('192.168.1.230:5173'));
    expect(result.apiBaseUrl).toBe('http://192.168.1.230:4000');
  });

  it('直连后端端口时保持原样', () => {
    const controller = controllerWithEnv({ PORT: 4000 });
    expect(controller.getConfig(request('192.168.1.230:4000')).apiBaseUrl).toBe(
      'http://192.168.1.230:4000',
    );
  });

  it('显式配置优先于 Host 推导（部署到域名后使用）', () => {
    const controller = controllerWithEnv({
      PORT: 4000,
      PUBLIC_API_BASE_URL: 'https://api.example.com/',
    });
    expect(controller.getConfig(request('10.0.0.5:5173')).apiBaseUrl).toBe(
      'https://api.example.com',
    );
  });

  it('80/443 端口不带端口号', () => {
    const controller = controllerWithEnv({ PORT: 443 });
    expect(controller.getConfig(request('erp.example.com')).apiBaseUrl).toBe(
      'http://erp.example.com',
    );
  });

  it('透出公网图片前缀与站点地址，空值返回空串而不是 undefined', () => {
    const result = controllerWithEnv({ PORT: 4000 }).getConfig(
      request('192.168.1.230:5173'),
    );
    expect(result.uploadPublicBaseUrl).toBe('');
    expect(result.webOrigin).toBe('');
    expect(result.product).toBe('FullstackSeed');
  });
});
