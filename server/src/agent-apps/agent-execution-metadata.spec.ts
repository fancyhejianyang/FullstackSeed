import type { AgentApp } from './entities/agent-app.entity';
import { buildExecutionMetadata } from './agent-execution-metadata';

const app = (overrides: Partial<AgentApp> = {}) =>
  ({
    id: 1,
    name: '产品助手',
    responsibility: '回答产品问题',
    instructionMarkdown: '内部工作要求',
    providerId: 3,
    providerName: '测试账号',
    models: ['model-a'],
    modelRouting: null,
    mediaModels: null,
    toolKeys: ['product.query'],
    writeEnabled: false,
    maxToolCalls: 5,
    timeoutSeconds: 60,
    maxConcurrentRuns: 1,
    ...overrides,
  }) as AgentApp;

describe('agent-execution-metadata', () => {
  it('configVersion 稳定且不含原始指令明文', () => {
    const startedAt = new Date('2026-10-18T00:00:00.000Z');
    const result = buildExecutionMetadata(app(), startedAt);
    expect(result.configVersion).toHaveLength(64);
    expect(result.configSnapshot.instructionMarkdown).toBeUndefined();
    expect(result.configSnapshot.instructionVersion).toMatch(/^[a-f0-9]{64}$/);
    // 相同配置重复生成，版本一致
    expect(buildExecutionMetadata(app(), startedAt).configVersion).toBe(
      result.configVersion,
    );
  });

  it('指令内容变化会改变配置版本', () => {
    const a = buildExecutionMetadata(app(), new Date());
    const b = buildExecutionMetadata(
      app({ instructionMarkdown: '改过的指令' }),
      new Date(),
    );
    expect(a.configVersion).not.toBe(b.configVersion);
  });

  it('租约到期时间 = 启动 + 超时 + 宽限', () => {
    const startedAt = new Date('2026-10-18T00:00:00.000Z');
    const result = buildExecutionMetadata(app({ timeoutSeconds: 60 }), startedAt);
    expect(result.leaseExpiresAt.getTime()).toBe(startedAt.getTime() + 90_000);
    expect(result.finishedAt).toBeNull();
    expect(result.statusReason).toBeNull();
  });
});
