import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MiaoshouProductResult } from './entities/miaoshou-product-result.entity';

/** 单次批量读取的 key 上限：一页最多 200 条，和删除接口的限制保持一致 */
const MAX_KEYS_PER_BATCH = 200;
/** 单份结果上限。正常 10–60KB，2MB 已经足够，超过说明前端传错了东西 */
const MAX_RESULT_BYTES = 2 * 1024 * 1024;
/** 结果保留天数：中间产物，够回看即可；超期由服务端清理 */
const KEEP_DAYS = 7;
/** 总条数上限，防止长期使用后无限增长 */
const MAX_ROWS = 3000;
/** 清理最多一小时跑一次，避免每次保存都扫表 */
const PRUNE_INTERVAL = 60 * 60 * 1000;

export interface ProductResultSnapshot {
  result: Record<string, unknown> | null;
  images: string[];
  updatedAt: number;
  /** 快照版本，前端保存时原样带回，用来识别「期间被别人改过」 */
  version: number;
  /** 最后写入人（用户名），用于冲突提示与列表展示 */
  updatedBy: string;
}

@Injectable()
export class MiaoshouProductResultService {
  private readonly logger = new Logger(MiaoshouProductResultService.name);
  private lastPruneAt = 0;

  constructor(
    @InjectRepository(MiaoshouProductResult)
    private readonly repo: Repository<MiaoshouProductResult>,
  ) {}

  /** 批量取结果：列表页一进来按可见行取，未命中的行前端按「未处理」展示 */
  async batch(keys: string[]): Promise<Record<string, ProductResultSnapshot>> {
    const unique = this.normalizeKeys(keys).slice(0, MAX_KEYS_PER_BATCH);
    if (!unique.length) return {};
    void this.pruneIfDue();
    const rows = await this.repo.find({ where: { id: In(unique) } });
    const out: Record<string, ProductResultSnapshot> = {};
    for (const row of rows) {
      out[row.id] = {
        result: this.parseResult(row.resultJson),
        images: Array.isArray(row.images) ? row.images.filter((url) => typeof url === 'string' && url) : [],
        updatedAt: row.updatedAt ? new Date(row.updatedAt).getTime() : Date.now(),
        version: Number(row.version ?? 0),
        updatedBy: row.updatedBy ?? '',
      };
    }
    return out;
  }

  /**
   * 保存一份结果。
   *
   * 前端有两种写入：转换完成（带 result）和只补了生成图（只有 images）。
   * 后者必须只更新图片列，不能把已有的 result 冲成 null——否则用户补一张图就把几十分钟的转换结果弄丢了。
   *
   * 多人共用时还有第三种情况：两个人先后保存同一商品。调用方带上 expectedVersion 时，
   * 版本对不上就返回 409（ConflictException），提示「谁刚刚改过」，而不是静默覆盖。
   * 不带 expectedVersion 的调用保持原来的「后写生效」，兼容旧前端与脚本。
   */
  async save(input: {
    key?: string;
    result?: unknown;
    images?: unknown;
    source?: string;
    expectedVersion?: unknown;
    updatedBy?: string;
  }): Promise<{
    key: string;
    saved: boolean;
    deleted: boolean;
    version: number;
    updatedBy: string;
  }> {
    const key = this.normalizeKey(input.key);
    const images = this.normalizeImages(input.images);
    const result = this.normalizeResult(input.result);
    const source = String(input.source ?? '').slice(0, 20);
    const updatedBy = String(input.updatedBy ?? '').slice(0, 64);
    const expectedVersion = this.normalizeVersion(input.expectedVersion);

    // 结果和图片都没了 = 前端把这条删了，直接清掉
    if (!result && !images.length) {
      await this.repo.delete({ id: key });
      return { key, saved: false, deleted: true, version: 0, updatedBy };
    }

    const resultJson = result ? JSON.stringify(result) : null;
    if (resultJson && resultJson.length > MAX_RESULT_BYTES) {
      throw new BadRequestException('转换结果过大，已拒绝保存');
    }

    const current = await this.repo.findOne({ where: { id: key } });
    if (current && expectedVersion !== null && current.version !== expectedVersion) {
      throw this.conflictOf(current);
    }

    if (!current) {
      const version = await this.insertRow({
        id: key,
        resultJson,
        images: images.length ? images : null,
        source,
        updatedBy,
      });
      this.logSaved(key, resultJson, images.length, updatedBy, version);
      void this.pruneIfDue();
      return { key, saved: true, deleted: false, version, updatedBy };
    }

    // 只更新这次真正带来的列：重跑转换不该清空生成图，补图也不该清空转换结果
    const patch: Partial<MiaoshouProductResult> = {
      source,
      updatedBy,
      updatedAt: new Date(),
    };
    if (resultJson) patch.resultJson = resultJson;
    if (images.length) patch.images = images;

    const builder = this.repo
      .createQueryBuilder()
      .update(MiaoshouProductResult)
      .set({ ...patch, version: () => 'version + 1' })
      .where('id = :id', { id: key });
    if (expectedVersion !== null) {
      builder.andWhere('version = :version', { version: expectedVersion });
    }
    const updated = await builder.execute();

    if (!updated.affected) {
      // 条件更新没命中：期间被删或被改。删除就当新建，被改就报冲突。
      const latest = await this.repo.findOne({ where: { id: key } });
      if (!latest) {
        const version = await this.insertRow({
          id: key,
          resultJson,
          images: images.length ? images : null,
          source,
          updatedBy,
        });
        this.logSaved(key, resultJson, images.length, updatedBy, version);
        void this.pruneIfDue();
        return { key, saved: true, deleted: false, version, updatedBy };
      }
      throw this.conflictOf(latest);
    }

    const nextVersion = (current.version ?? 0) + 1;
    this.logSaved(key, resultJson, images.length, updatedBy, nextVersion);
    void this.pruneIfDue();
    return { key, saved: true, deleted: false, version: nextVersion, updatedBy };
  }

  async remove(key?: string): Promise<{ key: string; deleted: boolean }> {
    const id = this.normalizeKey(key);
    const result = await this.repo.delete({ id });
    return { key: id, deleted: Boolean(result.affected) };
  }

  private normalizeKeys(keys: unknown): string[] {
    if (!Array.isArray(keys)) return [];
    return [...new Set(keys.map((key) => String(key ?? '').trim()).filter((key) => key && key.length <= 120))];
  }

  private normalizeKey(key: unknown): string {
    const id = String(key ?? '').trim();
    if (!id) throw new BadRequestException('缺少商品 key');
    if (id.length > 120) throw new BadRequestException('商品 key 过长');
    return id;
  }

  private normalizeImages(images: unknown): string[] {
    if (!Array.isArray(images)) return [];
    return [...new Set(images.map((url) => String(url ?? '').trim()).filter(Boolean))].slice(0, 30);
  }

  private normalizeResult(result: unknown): Record<string, unknown> | null {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    return result as Record<string, unknown>;
  }

  /** 期望版本：只接受非负整数；没传或不合法都当成「不做冲突检查」 */
  private normalizeVersion(value: unknown): number | null {
    if (value === undefined || value === null || value === '') return null;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  /**
   * 插入一行；并发下另一个请求刚好先插进去时，退化为更新而不是抛 500。
   * 返回落库后的版本号，供前端作为下一次保存的 expectedVersion。
   */
  private async insertRow(payload: {
    id: string;
    resultJson: string | null;
    images: string[] | null;
    source: string;
    updatedBy: string;
  }): Promise<number> {
    try {
      await this.repo.insert({ ...payload, version: 0, updatedAt: new Date() });
      return 0;
    } catch (error) {
      if (!this.isDuplicateEntry(error)) throw error;
      const patch: Partial<MiaoshouProductResult> = {
        source: payload.source,
        updatedBy: payload.updatedBy,
        updatedAt: new Date(),
      };
      if (payload.resultJson) patch.resultJson = payload.resultJson;
      if (payload.images) patch.images = payload.images;
      await this.repo
        .createQueryBuilder()
        .update(MiaoshouProductResult)
        .set({ ...patch, version: () => 'version + 1' })
        .where('id = :id', { id: payload.id })
        .execute();
      const after = await this.repo.findOne({ where: { id: payload.id } });
      return after?.version ?? 0;
    }
  }

  private isDuplicateEntry(error: unknown) {
    const source = error as {
      code?: string;
      driverError?: { code?: string };
    };
    const code = source?.code ?? source?.driverError?.code;
    return code === 'ER_DUP_ENTRY';
  }

  /**
   * 冲突异常。注意全局异常过滤器只透出 message（不转发自定义字段），
   * 所以「谁改的」必须写进文案里，前端才能直接展示。
   */
  private conflictOf(current: MiaoshouProductResult) {
    const editor = current.updatedBy || '其他人';
    return new ConflictException(`该商品已被 ${editor} 修改，请刷新后再保存`);
  }

  private logSaved(
    key: string,
    resultJson: string | null,
    imageCount: number,
    updatedBy: string,
    version: number,
  ) {
    this.logger.log(
      `结果快照已保存 key=${key} result=${
        resultJson ? `${Math.round(resultJson.length / 1024)}KB` : '无'
      } images=${imageCount} by=${updatedBy || '未知'} v=${version}`,
    );
  }

  private parseResult(raw: string | null): Record<string, unknown> | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      // 坏数据不该让整页读取失败，视为没有结果
      return null;
    }
  }

  /** 超期与超量清理。失败只记日志：清理是维护动作，不能影响正常读写。 */
  private async pruneIfDue(): Promise<void> {
    const now = Date.now();
    if (now - this.lastPruneAt < PRUNE_INTERVAL) return;
    this.lastPruneAt = now;
    try {
      const cutoff = new Date(now - KEEP_DAYS * 24 * 60 * 60 * 1000);
      await this.repo
        .createQueryBuilder()
        .delete()
        .where('updatedAt < :cutoff', { cutoff })
        .execute();
      // 超量时按更新时间保留最新的 MAX_ROWS 条
      await this.repo.query(
        `DELETE FROM miaoshou_product_results WHERE id IN (
           SELECT id FROM (
             SELECT id FROM miaoshou_product_results ORDER BY updatedAt DESC LIMIT 1000 OFFSET ${MAX_ROWS}
           ) AS expired
         )`,
      );
    } catch (error) {
      this.logger.warn(`清理历史转换结果失败：${(error as Error).message}`);
    }
  }
}
