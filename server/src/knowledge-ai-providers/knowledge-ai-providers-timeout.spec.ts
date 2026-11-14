import { createServer, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GatewayTimeoutException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import { KnowledgeAiProvidersService } from './knowledge-ai-providers.service';
import { KnowledgeAiProvider } from './entities/knowledge-ai-provider.entity';
import { AiFeatureConfig } from '../ai-feature-configs/entities/ai-feature-config.entity';
import { LogRecordsService } from '../log-records/log-records.service';

/**
 * 模型调用兜底超时：模型端挂起时必须被中断，而不是无限等待。
 * 这里用一个永不响应的本地 HTTP 服务模拟「模型端卡住」。
 */
describe('KnowledgeAiProvidersService 请求超时', () => {
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer((_request, _response) => {
      // 故意不返回：模拟模型端接受连接后挂起
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const buildService = (timeoutMs?: number) =>
    new KnowledgeAiProvidersService(
      {} as Repository<KnowledgeAiProvider>,
      {} as Repository<AiFeatureConfig>,
      {} as LogRecordsService,
      undefined,
      { get: () => (timeoutMs === undefined ? undefined : String(timeoutMs)) } as unknown as ConfigService,
    ) as unknown as {
      fetchWithExecution: (url: string, init: RequestInit) => Promise<Response>;
      withExecutionSignal: <T>(signal: AbortSignal, run: () => Promise<T>) => Promise<T>;
    };

  it('超过配置时长后抛出 504 而不是一直等待', async () => {
    const service = buildService(300);
    const startedAt = Date.now();
    await expect(service.fetchWithExecution(`${baseUrl}/hang`, { method: 'POST' })).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('客户端已取消时立刻结束，且不误报为超时', async () => {
    const service = buildService(5000);
    const controller = new AbortController();
    controller.abort();
    const startedAt = Date.now();
    // 取消在进入调用链时是同步抛出的，这里包一层 async 以断言 reject 语义
    const call = async () =>
      service.withExecutionSignal(controller.signal, () =>
        service.fetchWithExecution(`${baseUrl}/hang`, { method: 'POST' }),
      );
    await expect(call()).rejects.not.toBeInstanceOf(GatewayTimeoutException);
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });
});
