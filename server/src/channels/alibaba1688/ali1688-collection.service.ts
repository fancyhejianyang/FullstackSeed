import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Ali1688CollectedProduct } from './entities/ali1688-collected-product.entity';
import { Ali1688CollectionRule } from './entities/ali1688-collection-rule.entity';
import { Ali1688CollectionRun } from './entities/ali1688-collection-run.entity';
import { Ali1688SearchService } from './ali1688-search.service';
import type { SourcingProductSummary } from './ali1688-search.service';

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
  onModuleInit() { this.timer = setInterval(() => void this.tick(), 30_000); void this.tick(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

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
      await this.products.save(entity); saved++;
    }
    if (source !== 'scheduled') await this.runs.save(this.runs.create({ ruleId: null, source, status: 'success', foundCount: items.length, savedCount: saved, errorMessage: null }));
    return { saved };
  }
  async collectFromBrowser(items: Array<{ offerId: string; title: string; detailUrl: string; imageUrl?: string; price?: number; currency?: string; sourceSnapshot?: Record<string, unknown> }>) {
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
        raw: { ...safeSnapshot, browserCapture: true, sourcePage: item.detailUrl, collectedAt: new Date().toISOString() },
      };
    }).filter((item) => Number.isSafeInteger(item.offerId) && item.offerId > 0);
    return this.collect(normalized, 'browser_extension');
  }
  async listProducts(page = 1, pageSize = 20) {
    page = Math.max(1, Math.floor(page));
    pageSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
    const [list, total] = await this.products.findAndCount({ order: { collectedAt: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize });
    return { list, total, page, pageSize };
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
