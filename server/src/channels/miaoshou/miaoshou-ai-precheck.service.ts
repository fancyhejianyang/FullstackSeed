import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { getRuntimeStore } from '../../common/runtime/runtime-store';
import { KnowledgeAiProvidersService } from '../../knowledge-ai-providers/knowledge-ai-providers.service';

/**
 * 模型预检：批量转换前先探活一次，账号欠费 / 余额不足 / 密钥失效时立即失败。
 *
 * 批量场景下最贵的不是单次调用，而是「跑了 40 条才发现账号欠费」：
 * 转换一条商品要几十秒，后面每条还要重新走类目检索、属性规则、模型调用。
 * 这里用一次最小请求提前暴露账号级问题，成功与账号级失败都缓存 5 分钟，
 * 避免每条商品都白跑一次探活；网络抖动这类瞬时故障不缓存，下次仍会重试。
 */
export const AI_PRECHECK_CACHE_TTL_MS = 5 * 60_000;
/** 账号级失败的缓存只留 1 分钟：充值后不必等 5 分钟才能恢复，同批次也不会每条都探一次 */
export const AI_PRECHECK_FAILURE_TTL_MS = 60_000;

/** 账号级故障：重试不会恢复，必须充值 / 换配置，因此值得缓存。 */
const ACCOUNT_FAILURE_PATTERN =
  /Arrearage|欠费|Insufficient Balance|overdue payment|余额不足|invalid[_\s-]*(?:api[_\s-]*key|token)|unauthorized|authentication/i;

interface PrecheckTarget {
  providerId?: number | null;
  providerName?: string | null;
  model?: string | null;
}

@Injectable()
export class MiaoshouAiPrecheckService {
  private readonly logger = new Logger(MiaoshouAiPrecheckService.name);

  constructor(private readonly aiProviders: KnowledgeAiProvidersService) {}

  /** 通过则静默返回；不通过抛 400，消息里带账号、模型与真实原因。 */
  async assertUsable(target: PrecheckTarget): Promise<void> {
    const providerId = Number(target.providerId ?? 0);
    const model = String(target.model ?? '').trim();
    // 没有绑定账号时交给 callChat 自己报错，这里不抢它的判断
    if (!providerId || !model) return;

    const store = getRuntimeStore();
    const cacheKey = `miaoshou:ai-precheck:${providerId}:${model}`;
    const cached = await store.get(cacheKey).catch(() => null);
    if (cached === 'ok') return;
    if (cached?.startsWith('fail:')) {
      throw this.failure(cached.slice(5), target);
    }

    const result = await this.aiProviders.test({
      id: providerId,
      model,
      question: '预检：回复 ok',
    });
    if (result?.isSuccess) {
      await store.set(cacheKey, 'ok', AI_PRECHECK_CACHE_TTL_MS).catch(() => undefined);
      return;
    }

    const reason = String(result?.errorMessage ?? '').trim() || '模型接口调用失败';
    if (ACCOUNT_FAILURE_PATTERN.test(reason)) {
      // 账号级故障缓存下来，避免同一批商品每条都去打一次模型接口
      await store.set(cacheKey, `fail:${reason}`, AI_PRECHECK_FAILURE_TTL_MS).catch(() => undefined);
    }
    this.logger.warn(`模型预检未通过 provider=${providerId} model=${model}：${reason.slice(0, 200)}`);
    throw this.failure(reason, target);
  }

  /** 失败后清掉缓存：用户充值或改配置后不必等 5 分钟。 */
  async invalidate(target: PrecheckTarget): Promise<void> {
    const providerId = Number(target.providerId ?? 0);
    const model = String(target.model ?? '').trim();
    if (!providerId || !model) return;
    await getRuntimeStore().del(`miaoshou:ai-precheck:${providerId}:${model}`).catch(() => undefined);
  }

  private failure(reason: string, target: PrecheckTarget) {
    const label = [target.providerName, target.model].filter(Boolean).join(' / ');
    const hint = ACCOUNT_FAILURE_PATTERN.test(reason)
      ? '模型账号欠费、余额不足或密钥失效，请先充值或换一个可用的模型配置'
      : '模型接口暂时不可用，请稍后重试或换一个模型配置';
    return new BadRequestException(
      `AI 模型预检未通过${label ? `（${label}）` : ''}：${hint}。原始信息：${reason.slice(0, 200)}`,
    );
  }
}
