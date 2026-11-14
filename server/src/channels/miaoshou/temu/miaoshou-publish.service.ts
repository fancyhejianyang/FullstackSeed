import { BadRequestException, Injectable } from '@nestjs/common';
import { MiaoshouClientService } from '../miaoshou-client.service';
import { MIAOSHOU_FULL } from '../miaoshou-endpoints';
import { postWithRateLimitRetry } from './miaoshou-request';

/**
 * Temu 全托发布。
 *
 * 拆自 `MiaoshouTemuFullService`：发布链路和「写入采集箱」是两件事，
 * 分开后发布侧可以单独加闸门（预检、批量上限、店铺开关）而不动写入逻辑。
 */
@Injectable()
export class MiaoshouPublishService {
  constructor(private readonly client: MiaoshouClientService) {}

  /**
   * 发布：把全托采集箱里已认领的商品搬到店铺后台。
   *
   * 妙手这个接口只认 `shopIds` + `detailIds`（detailIds 是全托采集箱的
   * `collectBoxDetailId`，不是公共箱的 `commonCollectBoxDetailId`）。
   * 搬到店铺后台后仍是 Temu 侧的草稿，需要再在卖家中心提交审核才上线。
   */
  async publishChecked(body: Record<string, unknown>) {
    const shopIds = this.normalizeIds(body.shopIds);
    const detailIds = this.normalizeIds(body.detailIds);
    if (!shopIds.length) throw new BadRequestException('至少选择一个发布店铺');
    if (!detailIds.length) throw new BadRequestException('至少选择一个待发布商品');
    const raw = await postWithRateLimitRetry(() =>
      this.client.post<Record<string, unknown>>(MIAOSHOU_FULL.publish, {
        shopIds,
        detailIds,
      }),
    );
    return { ...raw, shopIds, detailIds };
  }

  /**
   * 发布并等待结果。
   *
   * 妙手 `save_move_collect_task` 只是"建任务"，接口立刻返回 success，
   * 真正的搬家由后台跑，失败原因只出现在发布记录里（例如
   * "Temu平台更新，当产地为中国时，必须选择省份"）。
   * 所以这里发完必须轮询发布记录，否则前端会把失败当成功。
   */
  async publishAndWait(body: Record<string, unknown>) {
    const shopIds = this.normalizeIds(body.shopIds);
    const detailIds = this.normalizeIds(body.detailIds);
    if (!shopIds.length) throw new BadRequestException('至少选择一个发布店铺');
    if (!detailIds.length) throw new BadRequestException('至少选择一个待发布商品');
    await postWithRateLimitRetry(() =>
      this.client.post<Record<string, unknown>>(MIAOSHOU_FULL.publish, {
        shopIds,
        detailIds,
      }),
    );

    const waitMs = Math.min(Math.max(Number(body.waitMs) || 24000, 4000), 60000);
    const deadline = Date.now() + waitMs;
    let latest: Array<Record<string, unknown>> = [];
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      latest = await this.readPublishRecords(detailIds);
      const settled = latest.filter(
        (item) => item.status === 'success' || item.status === 'fail',
      );
      if (settled.length >= detailIds.length) break;
    }

    const byDetail = new Map(latest.map((item) => [Number(item.detailId), item]));
    const list = detailIds.map(
      (detailId) =>
        byDetail.get(detailId) ?? {
          detailId,
          status: 'unknown',
          reason: '发布任务已提交，妙手后台还没回写结果，请到发布记录里再确认',
        },
    );
    return {
      list,
      published: list.filter((item) => item.status === 'success').length,
      failed: list.filter((item) => item.status === 'fail').length,
      pending: list.filter((item) => item.status === 'unknown').length,
    };
  }

  /** 按 detailId 读发布记录；同一商品可能有多条历史，取最新一条。 */
  private async readPublishRecords(
    detailIds: number[],
  ): Promise<Array<Record<string, unknown>>> {
    try {
      const raw = await this.client.post<Record<string, unknown>>(
        MIAOSHOU_FULL.publishRecords,
        { pageNo: 1, pageSize: 20 },
      );
      const payload = (
        (raw?.data as Record<string, unknown>)?.data ??
        raw?.data ??
        raw
      ) as Record<string, unknown>;
      const rows = (payload?.moveCollectDetailList ?? []) as Array<
        Record<string, unknown>
      >;
      const wanted = new Set(detailIds.map(String));
      const seen = new Set<string>();
      const list: Array<Record<string, unknown>> = [];
      for (const row of rows) {
        const detailId = String(row.collectBoxDetailId ?? '');
        if (!wanted.has(detailId) || seen.has(detailId)) continue;
        seen.add(detailId);
        list.push({
          detailId: Number(detailId),
          taskId: row.moveCollectTaskDetailId ?? null,
          shopId: Number(row.shopId) || null,
          shopName: row.shopName ?? '',
          title: row.title ?? '',
          status: String(row.status ?? 'unknown'),
          reason: row.reason ?? null,
          platformItemId: row.platformItemId ?? null,
          itemEditUrl: row.itemEditUrl ?? null,
          cid: row.cid ?? null,
          createdAt: row.gmtCreate ?? null,
        });
      }
      return list;
    } catch {
      return [];
    }
  }

  private normalizeIds(input: unknown): number[] {
    const list = Array.isArray(input)
      ? input
      : input === undefined || input === null
        ? []
        : [input];
    return [
      ...new Set(
        list
          .map((item) => Number(item))
          .filter((item) => Number.isFinite(item) && item > 0),
      ),
    ];
  }
}
