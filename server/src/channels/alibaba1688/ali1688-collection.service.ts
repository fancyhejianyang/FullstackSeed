import { Injectable, OnModuleDestroy, OnModuleInit,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Ali1688CollectedProduct } from './entities/ali1688-collected-product.entity';
import { Ali1688CollectionRule } from './entities/ali1688-collection-rule.entity';
import { Ali1688CollectionRun } from './entities/ali1688-collection-run.entity';
import { Ali1688SearchService } from './ali1688-search.service';
import type { SourcingProductSummary } from './ali1688-search.service';
import { runScheduledTick } from '../../common/runtime/distributed-lease';
import { parseCollectedProductExcel } from './ali1688-excel-import';

/** 采集端身份：同一套后端会被 Edge、Chrome 等多个浏览器同时回传。 */
export interface CollectorClientMeta {
  browser?: string;
  deviceName?: string;
  clientId?: string;
  extensionVersion?: string;
}

/** 浏览器插件上报并归一化后的单条商品。 */
interface BrowserCaptureRow {
  offerId: number;
  title: string;
  titleTrans: null;
  imageUrl: string | null;
  detailUrl: string;
  price: { price: number | null; promotionPrice: null; consignPrice: null; currency: string };
  monthSold: null;
  repurchaseRate: null;
  minOrderQuantity: null;
  tradeScore: null;
  seller: { openId: null; medalLevel: null; serviceScore: null };
  shippingTimeGuarantee: null;
  isOnePsale: boolean;
  isSelection: boolean;
  raw: Record<string, unknown>;
}

@Injectable()
export class Ali1688CollectionService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  constructor(
    @InjectRepository(Ali1688CollectedProduct) private readonly products: Repository<Ali1688CollectedProduct>,
    @InjectRepository(Ali1688CollectionRule) private readonly rules: Repository<Ali1688CollectionRule>,
    @InjectRepository(Ali1688CollectionRun) private readonly runs: Repository<Ali1688CollectionRun>,
    private readonly search: Ali1688SearchService,
  ) {}
  onModuleInit() { this.timer = setInterval(() => void this.scheduledTick(), 30_000); void this.scheduledTick(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /**
   * 定时采集按规则跑：两个实例同时读到同一条 `nextRunAt` 到期的规则会各采一遍、各写一条 run。
   * 用集群租约保证同一时刻只有一份在跑（单实例下行为不变）。
   */
  private scheduledTick() {
    return runScheduledTick('ali1688-collection', 10 * 60_000, () => this.tick());
  }

  async collect(items: SourcingProductSummary[], source: 'manual' | 'scheduled' | 'browser_extension' = 'manual') {
    let saved = 0;
    for (const item of items) {
      if (!item.offerId) continue;
      const row = await this.products.findOne({ where: { offerId: String(item.offerId) } });
      const entity = this.products.create({
        ...(row ?? {}), offerId: String(item.offerId), title: item.title,
        imageUrl: item.imageUrl, detailUrl: item.detailUrl,
        productData: item as unknown as Record<string, unknown>, source, collectedAt: new Date(),
      });
      await this.saveWithRetry(entity, { offerId: String(item.offerId) });
      saved++;
    }
    if (source !== 'scheduled') await this.runs.save(this.runs.create({ ruleId: null, source, status: 'success', foundCount: items.length, savedCount: saved, errorMessage: null }));
    return { saved };
  }

  /**
   * 浏览器插件回传。
   *
   * 多个浏览器可以同时采集：同一 offerId 重复采集时不再整份覆盖，
   * 而是按「谁的资料更全」逐字段合并（详情页 > 列表卡片），
   * 并发插入撞唯一索引时回退成更新，不会返回 500。
   */
  async collectFromBrowser(
    items: Array<{ offerId: string; title: string; detailUrl: string; imageUrl?: string; price?: number; currency?: string; sourceSnapshot?: Record<string, unknown> }>,
    client?: CollectorClientMeta,
    runSource: 'browser_extension' | 'excel_import' = 'browser_extension',
  ) {
    const clientMeta = client
      ? { ...client, receivedAt: new Date().toISOString() }
      : undefined;
    const normalized = items.filter((item) => {
      try { const url = new URL(item.detailUrl); return url.protocol === 'https:' && (url.hostname === '1688.com' || url.hostname.endsWith('.1688.com')); }
      catch { return false; }
    }).map((item) => {
      // 详情页快照现在含属性表与详情描述，体积比旧版大；
      // 超限时不能再整份丢掉（否则 AI 又拿不到材质/尺寸），只裁掉最占地方的描述。
      const snapshot = (item.sourceSnapshot ?? {}) as Record<string, unknown>;
      const oversized = JSON.stringify(snapshot).length > 20000;
      const safeSnapshot = oversized
        ? { ...snapshot, description: String(snapshot.description ?? '').slice(0, 1500) }
        : snapshot;
      return {
        offerId: Number(item.offerId), title: item.title, titleTrans: null, imageUrl: item.imageUrl ?? null,
        detailUrl: item.detailUrl, price: { price: item.price ?? null, promotionPrice: null, consignPrice: null, currency: item.currency ?? 'CNY' },
        monthSold: null, repurchaseRate: null, minOrderQuantity: null, tradeScore: null,
        seller: { openId: null, medalLevel: null, serviceScore: null }, shippingTimeGuarantee: null,
        isOnePsale: false, isSelection: false,
        raw: {
          ...safeSnapshot, browserCapture: true, sourcePage: item.detailUrl,
          collectedAt: new Date().toISOString(),
          ...(clientMeta ? { client: clientMeta, clientLabel: this.clientLabel(clientMeta) } : {}),
        },
      } as BrowserCaptureRow;
    }).filter((item) => Number.isSafeInteger(item.offerId) && item.offerId > 0);

    let saved = 0;
    for (const item of normalized) {
      await this.saveBrowserCapture(item, runSource === 'excel_import' ? 'excel_import' : 'browser_extension');
      saved++;
    }
    await this.runs.save(this.runs.create({ ruleId: null, source: runSource, status: 'success', foundCount: items.length, savedCount: saved, errorMessage: null }));
    return { saved };
  }

  /**
   * Excel 批量导入：列名不固定，解析见 ali1688-excel-import.ts。
   * 入库复用 collectFromBrowser，去重与浏览器插件完全一致（按 offerId upsert）。
   */
  async importFromExcel(buffer: Buffer) {
    const parsed = await parseCollectedProductExcel(buffer);
    if (!parsed.rows.length) {
      const reason = parsed.skipped[0]?.reason ?? '没有可导入的商品行';
      throw new BadRequestException(`Excel 里没有可导入的商品：${reason}`);
    }
    const { saved } = await this.collectFromBrowser(
      parsed.rows,
      { browser: 'Excel', deviceName: 'Excel 导入', clientId: 'excel-import' },
      'excel_import',
    );
    return {
      saved,
      total: parsed.rows.length + parsed.skipped.length,
      skipped: parsed.skipped.length,
      // 前端只展示前 20 条原因，避免几千行时弹窗撑爆
      errors: parsed.skipped.slice(0, 20),
    };
  }

  private async saveBrowserCapture(incoming: BrowserCaptureRow, source: 'browser_extension' | 'excel_import' = 'browser_extension') {
    const offerId = String(incoming.offerId);
    const existing = await this.products.findOne({ where: { offerId } });
    const payload = existing
      ? this.mergeBrowserCapture(existing.productData, incoming)
      : incoming;
    const entity = this.products.create({
      ...(existing ?? {}), offerId,
      title: String(payload.title ?? ''), imageUrl: payload.imageUrl, detailUrl: payload.detailUrl,
      productData: payload as unknown as Record<string, unknown>,
      source, collectedAt: new Date(),
    });
    await this.saveWithRetry(entity, { offerId, incoming });
  }

  private async saveWithRetry(
    entity: Ali1688CollectedProduct,
    options?: { offerId?: string; incoming?: BrowserCaptureRow },
  ) {
    try {
      await this.products.save(entity);
    } catch (error) {
      // 两个浏览器同时采集同一商品时会同时插入，后到的一个会撞唯一索引
      if (!this.isDuplicateKey(error) || !options?.offerId) throw error;
      const conflicted = await this.products.findOne({ where: { offerId: options.offerId } });
      if (!conflicted) throw error;
      const productData: Record<string, unknown> = options.incoming
        ? (this.mergeBrowserCapture(conflicted.productData, options.incoming) as unknown as Record<string, unknown>)
        : entity.productData;
      await this.products.save(this.products.merge(conflicted, {
        title: entity.title, imageUrl: entity.imageUrl, detailUrl: entity.detailUrl,
        productData, source: entity.source, collectedAt: entity.collectedAt,
      }));
    }
  }

  /**
   * 逐字段合并两次采集：数组取更长的、描述取更长的、captureMode 保留 detail。
   * 价格与采集时间以最新一次为准（价格会变），其余事实资料只增不减。
   */
  private mergeBrowserCapture(previous: Record<string, unknown>, incoming: BrowserCaptureRow): BrowserCaptureRow {
    const before = (previous ?? {}) as Record<string, any>;
    const beforeRaw = (before.raw ?? {}) as Record<string, any>;
    const incomingRaw = (incoming.raw ?? {}) as Record<string, any>;
    const richer = (key: string) => {
      const oldValue = beforeRaw[key];
      const newValue = incomingRaw[key];
      if (Array.isArray(oldValue) && Array.isArray(newValue)) return newValue.length >= oldValue.length ? newValue : oldValue;
      if (key === 'description') return String(newValue ?? '').length >= String(oldValue ?? '').length ? newValue : oldValue;
      return newValue ?? oldValue;
    };
    const raw: Record<string, unknown> = { ...beforeRaw, ...incomingRaw };
    raw.imageUrls = richer('imageUrls');
    raw.attributes = richer('attributes');
    raw.skuAttrs = richer('skuAttrs');
    raw.skuGroups = richer('skuGroups');
    raw.description = richer('description');
    // 三围与诊断是「本次采集的事实」：新一次没采到就是没有，不能沿用上一次的值。
    // 否则插件修好误抓（曾把页面上的重量上限 99999 当毛重）后，旧脏值会一直留在记录里。
    raw.packageInfo = incomingRaw.packageInfo;
    raw.diagnostics = incomingRaw.diagnostics;
    // 详情页采集比列表卡片信息量大，任何一方采到 detail 都以 detail 记
    if (beforeRaw.captureMode === 'detail' || incomingRaw.captureMode === 'detail') raw.captureMode = 'detail';
    if (!raw.client && beforeRaw.client) raw.client = beforeRaw.client;
    if (!raw.clientLabel && beforeRaw.clientLabel) raw.clientLabel = beforeRaw.clientLabel;

    const beforeTitle = String(before.title ?? '');
    const title = String(incoming.title ?? '').length >= beforeTitle.length ? incoming.title : beforeTitle;
    return {
      ...incoming,
      title: title || incoming.title,
      imageUrl: incoming.imageUrl ?? (before.imageUrl as string | null) ?? null,
      price: incoming.price?.price ? incoming.price : ((before.price as BrowserCaptureRow['price']) ?? incoming.price),
      raw,
    };
  }

  private isDuplicateKey(error: unknown) {
    const code = (error as { code?: string; errno?: number })?.code ?? '';
    const errno = (error as { errno?: number })?.errno;
    return code === 'ER_DUP_ENTRY' || errno === 1062;
  }

  private clientLabel(client: CollectorClientMeta) {
    const browser = (client.browser ?? '').trim();
    const device = (client.deviceName ?? '').trim();
    if (browser && device && device !== browser) return `${browser} · ${device}`.slice(0, 120);
    return (browser || device).slice(0, 120);
  }

  async listProducts(page = 1, pageSize = 20) {
    page = Math.max(1, Math.floor(page));
    pageSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
    const [list, total] = await this.products.findAndCount({ order: { collectedAt: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize });
    // 多浏览器采集时，列表要能看出这条记录最近来自哪个浏览器
    return {
      list: list.map((row) => {
        const raw = (row.productData?.raw ?? {}) as Record<string, unknown>;
        const client = (raw.client ?? {}) as CollectorClientMeta;
        return { ...row, client: this.clientLabel(client) || null };
      }),
      total, page, pageSize,
    };
  }
  /** 删除采集记录。采集资料可再生（重新采集即可恢复），直接物理删除。 */
  async removeProduct(id: number) {
    const result = await this.products.delete(id);
    if (!result.affected) throw new NotFoundException('采集记录不存在或已删除');
    return { removed: result.affected };
  }

  /** 批量删除采集记录（本地表物理删除，重新采集可再生） */
  async removeProducts(ids: number[]) {
    const result = await this.products.delete(ids);
    return { removed: result.affected ?? 0 };
  }

  async listRules() { return this.rules.find({ order: { id: 'DESC' } }); }
  async listRuns(page = 1, pageSize = 20) {
    const [list, total] = await this.runs.findAndCount({ order: { createdAt: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize });
    return { list, total, page, pageSize };
  }
  async createRule(input: { name: string; keyword: string; country?: string; intervalMinutes?: number }) {
    const intervalMinutes = Math.max(15, Math.min(10080, Number(input.intervalMinutes ?? 60)));
    return this.rules.save(this.rules.create({ name: input.name, keyword: input.keyword, country: input.country ?? 'en', intervalMinutes, isActive: true, nextRunAt: new Date(Date.now() + intervalMinutes * 60_000), lastStatus: 'pending', lastError: null }));
  }
  async setRuleActive(id: number, isActive: boolean) {
    await this.rules.update(id, { isActive, nextRunAt: isActive ? new Date() : null });
    return this.rules.findOneBy({ id });
  }
  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.rules.createQueryBuilder('r').where('r.isActive = :active', { active: true }).andWhere('r.nextRunAt <= :now', { now: new Date() }).getMany();
      for (const rule of due) {
        rule.lastRunAt = new Date(); rule.nextRunAt = new Date(Date.now() + rule.intervalMinutes * 60_000); rule.lastStatus = 'running'; rule.lastError = null; await this.rules.save(rule);
        const run = await this.runs.save(this.runs.create({ ruleId: rule.id, source: 'scheduled', status: 'running', foundCount: 0, savedCount: 0, errorMessage: null }));
        try {
          const result = await this.search.searchByKeyword({ keyword: rule.keyword, country: rule.country as never, beginPage: 1, pageSize: 20 } as never);
          const collected = await this.collect(result.items, 'scheduled'); rule.lastStatus = 'success'; run.status = 'success'; run.foundCount = result.items.length; run.savedCount = collected.saved;
        } catch (error) { rule.lastStatus = 'failed'; rule.lastError = error instanceof Error ? error.message.slice(0, 1000) : '采集失败'; run.status = 'failed'; run.errorMessage = rule.lastError; }
        await this.runs.save(run);
        await this.rules.save(rule);
      }
    } finally { this.ticking = false; }
  }
}
