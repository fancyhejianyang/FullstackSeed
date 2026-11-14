import { createHash } from 'node:crypto';
import { AGENT_EXECUTION_LEASE_GRACE_MS } from './agent-execution-runtime.service';
import type { AgentApp } from './entities/agent-app.entity';

/**
 * 执行记录的元数据快照：把 Agent 配置哈希成 configVersion，
 * 便于排查「当时用的是哪份配置」。纯函数。
 */
export function buildExecutionMetadata(app: AgentApp, startedAt: Date) {
  const instructionVersion = createHash('sha256')
    .update(app.instructionMarkdown)
    .digest('hex');
  const configSnapshot: Record<string, unknown> = {
    agentAppId: app.id,
    name: app.name,
    responsibility: app.responsibility,
    instructionVersion,
    providerId: app.providerId,
    providerName: app.providerName,
    models: [...(app.models ?? [])],
    modelRouting: app.modelRouting,
    mediaModels: app.mediaModels,
    toolKeys: [...(app.toolKeys ?? [])],
    writeEnabled: app.writeEnabled,
    maxToolCalls: app.maxToolCalls,
    timeoutSeconds: app.timeoutSeconds,
    maxConcurrentRuns: app.maxConcurrentRuns,
  };
  return {
    configSnapshot,
    configVersion: createHash('sha256')
      .update(JSON.stringify(configSnapshot))
      .digest('hex'),
    statusReason: null,
    failureStage: null,
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    modelCallDurationMs: null,
    startedAt,
    heartbeatAt: startedAt,
    leaseExpiresAt: new Date(
      startedAt.getTime() +
        app.timeoutSeconds * 1000 +
        AGENT_EXECUTION_LEASE_GRACE_MS,
    ),
    finishedAt: null,
  };
}
