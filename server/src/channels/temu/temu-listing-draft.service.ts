import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Like, Repository } from 'typeorm';
import { Ali1688CollectedProduct } from '../alibaba1688/entities/ali1688-collected-product.entity';
import { Shop } from '../shops/entities/shop.entity';
import { CreateTemuListingDraftDto, QueryTemuListingDraftDto, UpdateTemuListingDraftDto } from './dto/temu-listing-draft.dto';
import { TemuListingDraft } from './entities/temu-listing-draft.entity';

@Injectable()
export class TemuListingDraftService {
  constructor(
    @InjectRepository(TemuListingDraft) private readonly drafts: Repository<TemuListingDraft>,
    @InjectRepository(Ali1688CollectedProduct) private readonly sources: Repository<Ali1688CollectedProduct>,
    @InjectRepository(Shop) private readonly shops: Repository<Shop>,
  ) {}

  async list(query: QueryTemuListingDraftDto) {
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);
    const where: Record<string, unknown> = {};
    if (query.status) where.status = query.status;
    if (query.keyword?.trim()) where.title = Like(`%${query.keyword.trim()}%`);
    const [list, total] = await this.drafts.findAndCount({ where, order: { updatedAt: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize });
    const shops = await this.shops.find({ where: { id: In([...new Set(list.map((item) => item.shopId))]) } });
    const shopNames = new Map(shops.map((shop) => [shop.id, shop.name]));
    return { list: list.map((item) => ({ ...item, shopName: shopNames.get(item.shopId) ?? '' })), total, page, pageSize };
  }

  async findOne(id: number) {
    const draft = await this.drafts.findOne({ where: { id } });
    if (!draft) throw new NotFoundException('刊登草稿不存在');
    const shop = await this.shops.findOne({ where: { id: draft.shopId } });
    return { ...draft, shopName: shop?.name ?? '' };
  }

  async createFromSource(dto: CreateTemuListingDraftDto) {
    const source = await this.sources.findOne({ where: { id: dto.sourceProductId } });
    if (!source) throw new NotFoundException('1688 货源记录不存在');
    const shop = await this.shops.findOne({ where: { id: dto.shopId } });
    if (!shop || shop.channel !== 'temu') throw new NotFoundException('Temu 店铺不存在');
    if (!shop.isEnabled) throw new BadRequestException('Temu 店铺已停用');

    const existing = await this.drafts.findOne({ where: { sourceProductId: source.id, shopId: shop.id } });
    if (existing) return this.findOne(existing.id);

    const product = source.productData as Record<string, unknown>;
    const raw = (product.raw && typeof product.raw === 'object' ? product.raw : {}) as Record<string, unknown>;
    const price = (product.price && typeof product.price === 'object' ? product.price : {}) as Record<string, unknown>;
    const sourceSkus = Array.isArray(product.skuInfo) ? product.skuInfo : Array.isArray(raw.skuInfo) ? raw.skuInfo : [];
    const variants = sourceSkus.length ? sourceSkus.map((row, index) => this.toVariant(row as Record<string, unknown>, index, source.imageUrl)) : [{
      sourceSkuId: null, sellerSku: '', name: source.title, specifications: {},
      sourceCost: price.consignPrice ?? price.price ?? null, salePrice: null, stock: null, images: source.imageUrl ? [source.imageUrl] : [],
    }];
    const categoryId = raw.categoryId ?? raw.bizCategoryId;
    const listingData = {
      title: String(product.titleTrans || product.title || source.title),
      description: String(product.description ?? raw.description ?? ''),
      categoryId: categoryId === undefined ? '' : String(categoryId),
      images: source.imageUrl ? [source.imageUrl] : [],
      attributes: [],
      variants,
      currency: typeof price.currency === 'string' ? price.currency : 'USD',
    };
    const draft = this.drafts.create({
      sourceProductId: source.id, sourceOfferId: source.offerId, shopId: shop.id,
      title: listingData.title, description: listingData.description,
      categoryId: listingData.categoryId || null, listingData,
      sourceSnapshot: { offerId: source.offerId, title: source.title, detailUrl: source.detailUrl, imageUrl: source.imageUrl, productData: product },
      status: 'draft', reviewNote: null,
    });
    return this.findOne((await this.drafts.save(draft)).id);
  }

  async update(id: number, dto: UpdateTemuListingDraftDto) {
    const draft = await this.getEntity(id);
    if (draft.status === 'approved') throw new BadRequestException('已审核通过的草稿不能直接编辑，请重新创建草稿');
    if (dto.title !== undefined) draft.title = dto.title.trim();
    if (dto.description !== undefined) draft.description = dto.description?.trim() || null;
    if (dto.categoryId !== undefined) draft.categoryId = dto.categoryId?.trim() || null;
    if (dto.listingData !== undefined) {
      draft.listingData = dto.listingData;
      if (typeof dto.listingData.title === 'string') draft.title = dto.listingData.title.trim();
      if (typeof dto.listingData.description === 'string') draft.description = dto.listingData.description.trim() || null;
      if (typeof dto.listingData.categoryId === 'string') draft.categoryId = dto.listingData.categoryId.trim() || null;
    }
    if (draft.status === 'pending_review') draft.status = 'draft';
    draft.reviewNote = null;
    await this.drafts.save(draft);
    return this.findOne(id);
  }

  async submitReview(id: number) {
    const draft = await this.getEntity(id);
    if (draft.status === 'approved') throw new BadRequestException('草稿已审核通过');
    const data = draft.listingData as Record<string, unknown>;
    const variants = Array.isArray(data.variants) ? data.variants as Array<Record<string, unknown>> : [];
    const errors: string[] = [];
    if (!draft.title.trim()) errors.push('标题不能为空');
    if (!draft.description?.trim()) errors.push('商品描述不能为空');
    if (!draft.categoryId?.trim()) errors.push('Temu 类目不能为空');
    if (!Array.isArray(data.images) || !data.images.length) errors.push('至少需要一张商品图片');
    if (!variants.length) errors.push('至少需要一个 SKU');
    variants.forEach((variant, index) => {
      if (!String(variant.sellerSku ?? '').trim()) errors.push(`SKU ${index + 1} 缺少商家 SKU 编码`);
      if (!(Number(variant.salePrice) > 0)) errors.push(`SKU ${index + 1} 售价必须大于 0`);
      if (variant.stock === null || variant.stock === undefined || variant.stock === '' || !(Number(variant.stock) >= 0)) errors.push(`SKU ${index + 1} 库存不能为空且不能小于 0`);
    });
    if (errors.length) throw new BadRequestException({ message: '刊登信息未通过校验', errors });
    draft.status = 'pending_review';
    draft.reviewNote = null;
    await this.drafts.save(draft);
    return this.findOne(id);
  }

  async approve(id: number) {
    const draft = await this.getEntity(id);
    if (draft.status !== 'pending_review') throw new BadRequestException('只有待审核草稿可以审核');
    draft.status = 'approved';
    await this.drafts.save(draft);
    return this.findOne(id);
  }

  private async getEntity(id: number) {
    const draft = await this.drafts.findOne({ where: { id } });
    if (!draft) throw new NotFoundException('刊登草稿不存在');
    return draft;
  }

  private toVariant(row: Record<string, unknown>, index: number, imageUrl: string | null) {
    const cost = Number(row.price);
    const stock = Number(row.amountOnSale);
    return {
      sourceSkuId: row.skuId ?? null,
      sellerSku: '',
      name: String(row.specAttrs ?? `SKU ${index + 1}`),
      specifications: row.specAttrs ?? {},
      sourceCost: Number.isFinite(cost) ? cost : null,
      salePrice: null,
      stock: Number.isFinite(stock) ? stock : null,
      images: imageUrl ? [imageUrl] : [],
    };
  }
}
