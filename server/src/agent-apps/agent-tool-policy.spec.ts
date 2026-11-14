import type { AuthUser } from '../common/decorators/current-user.decorator';
import type { AgentApp } from './entities/agent-app.entity';
import type { AgentPendingAction } from './entities/agent-pending-action.entity';
import {
  AGENT_PLATFORM_INSTRUCTION_MARKDOWN,
  buildAgentSystemPrompt,
  hasAnyPermission,
  resolveBusinessToolKey,
  resolveExecutionToolKey,
  toolUnavailableReason,
} from './agent-tool-policy';

const user = (permissions: string[], isAdmin = false) =>
  ({ userId: 1, isAdmin, permissions }) as AuthUser;

const app = (overrides: Partial<AgentApp> = {}) =>
  ({
    id: 1,
    name: '产品助手',
    responsibility: '回答产品问题',
    toolKeys: ['product.query', 'productSku.create'],
    writeEnabled: true,
    ...overrides,
  }) as AgentApp;

describe('agent-tool-policy', () => {
  describe('resolveBusinessToolKey / resolveExecutionToolKey', () => {
    it('查询与写入映射到业务工具键，其余回落到模型聊天', () => {
      expect(resolveBusinessToolKey('query')).toBe('product.query');
      expect(resolveBusinessToolKey('prepare_write')).toBe('productSku.create');
      expect(resolveBusinessToolKey('answer')).toBeNull();
      expect(resolveExecutionToolKey('answer')).toBe('model.chat');
      expect(resolveExecutionToolKey('clarify')).toBe('model.chat');
    });
  });

  describe('toolUnavailableReason', () => {
    it('按判定顺序逐层拦截：未接执行器优先于未授权', () => {
      expect(toolUnavailableReason(app(), 'demo.delete', user([]), [])).toContain(
        '尚未接通执行器',
      );
      expect(
        toolUnavailableReason(app({ toolKeys: [] }), 'product.query', user([]), []),
      ).toContain('未授权');
    });

    it('写入开关关闭时拦截写工具', () => {
      expect(
        toolUnavailableReason(
          app({ writeEnabled: false }),
          'productSku.create',
          user(['Product.read', 'ProductSku.create']),
          ['productSku.create'],
        ),
      ).toContain('写入总开关已关闭');
    });

    it('业务指令停用时拦截', () => {
      expect(
        toolUnavailableReason(app(), 'product.query', user([]), []),
      ).toContain('已停用或不允许聊天调用');
    });

    it('查询需要读权限之一，写入需要读与建两重权限', () => {
      expect(
        toolUnavailableReason(app(), 'product.query', user([]), ['product.query']),
      ).toContain('Product.read 或 ProductSku.read');
      expect(
        toolUnavailableReason(
          app(),
          'productSku.create',
          user(['Product.read']),
          ['productSku.create'],
        ),
      ).toContain('ProductSku.create');
    });

    it('管理员绕过权限校验', () => {
      expect(
        toolUnavailableReason(app(), 'product.query', user([], true), [
          'product.query',
        ]),
      ).toBeNull();
    });

    it('条件全部满足时返回 null', () => {
      expect(
        toolUnavailableReason(app(), 'product.query', user(['Product.read']), [
          'product.query',
        ]),
      ).toBeNull();
    });
  });

  describe('hasAnyPermission', () => {
    it('管理员或命中任一权限即通过', () => {
      expect(hasAnyPermission(user([], true), ['Product.read'])).toBe(true);
      expect(hasAnyPermission(user(['ProductSku.read']), ['Product.read'])).toBe(
        false,
      );
    });
  });

  describe('buildAgentSystemPrompt', () => {
    it('拼接职责、工作指令、平台边界与能力清单', () => {
      const prompt = buildAgentSystemPrompt(
        app({ instructionMarkdown: '# 工作目标\n\n回答产品问题。' }),
        user(['Product.read']),
        ['product.query'],
      );
      expect(prompt).toContain('## Agent 职责');
      expect(prompt).toContain('# 工作目标');
      expect(prompt).toContain(AGENT_PLATFORM_INSTRUCTION_MARKDOWN.slice(0, 20));
      expect(prompt).toContain('product.query：可查询产品/SKU 事实。');
      // 未进入 executableToolKeys 的指令给出停用原因
      expect(prompt).toContain('productSku.create：业务指令 productSku.create 已停用');
    });

    it('存在待确认操作时向模型明确其 ID 与版本', () => {
      const pendingAction = {
        id: 42,
        version: 3,
        status: 'pending',
        toolKey: 'productSku.create',
      } as AgentPendingAction;
      const prompt = buildAgentSystemPrompt(
        app(),
        user([]),
        [],
        pendingAction,
      );
      expect(prompt).toContain('ID 42，版本 3');
    });
  });
});
