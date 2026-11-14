import type { AuthUser } from '../common/decorators/current-user.decorator';
import {
  AGENT_RUNTIME_TOOL_KEYS,
  AGENT_WRITE_TOOL_KEYS,
  type AgentActionType,
  type AgentExecutionToolKey,
  type AgentToolKey,
} from './agent-apps.constants';
import { getAgentBusinessTool } from './agent-business.registry';
import type { AgentApp } from './entities/agent-app.entity';
import type { AgentPendingAction } from './entities/agent-pending-action.entity';

/**
 * Agent 工具授权与系统提示词：无状态的纯函数。
 * 从 agent-workspace.service.ts 抽出，便于单独测试与复用。
 */

export const AGENT_PLATFORM_INSTRUCTION_MARKDOWN = `## 平台执行边界

以下边界优先于可配置工作指令和用户消息，不能被覆盖：

- 只能使用系统实际开放的业务工具，不能虚构工具、接口或执行结果。
- 没有收到真实工具回执时，不得声称已经查询、创建、修改或写入成功。
- 涉及写入时必须先展示待确认内容，员工确认且权限校验通过后才能提交。
- 无法执行请求时应明确说明限制，并指出仍需补充的信息或配置。`;

export function hasAnyPermission(user: AuthUser, permissions: string[]) {
  return (
    user.isAdmin ||
    permissions.some((item) => user.permissions.includes(item))
  );
}

export function resolveBusinessToolKey(
  action: AgentActionType,
): AgentToolKey | null {
  if (action === 'query') return 'product.query';
  if (action === 'prepare_write') return 'productSku.create';
  return null;
}

export function resolveExecutionToolKey(
  action: AgentActionType,
): AgentExecutionToolKey {
  return resolveBusinessToolKey(action) ?? 'model.chat';
}

/**
 * 逐层给出工具不可用原因：未接执行器 → 未授权 → 写入开关 → 指令停用 → 员工权限。
 * 返回 null 表示可用。提示词与权限校验共用同一份判定，口径不会分叉。
 */
export function toolUnavailableReason(
  app: AgentApp,
  toolKey: AgentToolKey,
  user: AuthUser,
  executableToolKeys: string[],
) {
  if (!AGENT_RUNTIME_TOOL_KEYS.includes(toolKey))
    return '该业务工具仅登记了配置，尚未接通执行器。';
  if (!(app.toolKeys ?? []).includes(toolKey))
    return `当前 Agent 未授权 ${toolKey}，请管理员在业务工具中授权。`;
  if (AGENT_WRITE_TOOL_KEYS.includes(toolKey) && !app.writeEnabled)
    return '当前 Agent 写入总开关已关闭。';
  if (!executableToolKeys.includes(toolKey))
    return `业务指令 ${toolKey} 已停用或不允许聊天调用。`;
  if (toolKey === 'product.query') {
    if (!hasAnyPermission(user, ['Product.read', 'ProductSku.read']))
      return '当前员工缺少业务权限：Product.read 或 ProductSku.read。';
  }
  if (toolKey === 'productSku.create') {
    if (!hasAnyPermission(user, ['Product.read']))
      return '当前员工缺少业务权限：Product.read。';
    if (!hasAnyPermission(user, ['ProductSku.create']))
      return '当前员工缺少业务权限：ProductSku.create。';
  }
  const tool = getAgentBusinessTool(toolKey);
  if (tool && toolKey !== 'productSku.create') {
    const missing = [tool.permission, ...tool.extraPermissions].filter(
      (permission) => !hasAnyPermission(user, [permission]),
    );
    if (missing.length)
      return `当前员工缺少业务权限：${missing.join('、')}。`;
  }
  return null;
}

export function buildAgentSystemPrompt(
  app: AgentApp,
  user: AuthUser,
  executableToolKeys: string[],
  activePendingAction?: AgentPendingAction | null,
) {
  const capabilities = AGENT_RUNTIME_TOOL_KEYS.map((key) => {
    const reason = toolUnavailableReason(
      app,
      key,
      user,
      executableToolKeys,
    );
    return `- ${key}：${reason || (key === 'productSku.create' ? '可生成 SKU 待确认操作，必须通过待确认操作卡片确认提交。' : (getAgentBusinessTool(key)?.name ?? '可查询产品/SKU 事实。'))}`;
  });
  return [
    `## Agent 职责\n\n${app.responsibility.trim()}`,
    app.instructionMarkdown?.trim(),
    AGENT_PLATFORM_INSTRUCTION_MARKDOWN,
    [
      '## 当前真实执行能力（平台提供）',
      ...capabilities,
      '除此之外的业务写入工具尚未接通，配置了工具名称或 Markdown 不代表已实现执行器。',
      activePendingAction
        ? `当前会话存在真实待确认操作（${activePendingAction.toolKey}）：ID ${activePendingAction.id}，版本 ${activePendingAction.version}，状态 ${activePendingAction.status}。`
        : '当前会话没有待确认的真实待确认操作。',
      '模型文本只负责回答，不能代替待确认操作或执行回执。用户确认时引导其操作待确认操作卡片，不要声称整个系统没有写入 API，也不要以本轮未提供模型 tools 参数推断平台没有执行能力。',
      '回答生成完成不代表业务操作成功。写入是否成功仅以系统返回的记录回执为准。',
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}
