import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChannelTokenCryptoService } from '../channel-token-crypto.service';
import { CHANNEL_REGION_LABELS, resolveTemuHost, SHOP_STATUS_LABELS } from '../channels.constants';
import type { ChannelKey, ChannelRegion, ShopStatus } from '../channels.constants';
import { TemuClientService } from '../temu/temu-client.service';
import type { TemuCredentials, TemuResponse } from '../temu/temu-client.service';
import { TEMU_METHODS } from '../temu/temu-endpoints';
import { CreateShopDto, TestShopConnectionDto, UpdateShopDto } from './dto/shop.dto';
import { Shop } from './entities/shop.entity';

export interface ShopPublicView {
  id: number;
  name: string;
  channel: ChannelKey;
  region: ChannelRegion;
  regionLabel: string;
  host: string;
  mallId: string | null;
  appKey: string | null;
  status: ShopStatus;
  statusLabel: string;
  hasAppSecret: boolean;
  hasAccessToken: boolean;
  accessTokenTail: string | null;
  tokenExpiresAt: Date | null;
  authScopes: string[] | null;
  isEnabled: boolean;
  lastCheckedAt: Date | null;
  lastError: string | null;
  remark: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShopConnectionResult {
  ok: boolean;
  host: string;
  type: string;
  response: TemuResponse<unknown>;
}

/** 授权类问题的错误特征，命中后把店铺标成「授权失效」，引导卖家重新授权 */
const AUTH_ERROR_PATTERN = /token|permission|authoriz|scope|401|403/i;

@Injectable()
export class ShopsService {
  private readonly logger = new Logger(ShopsService.name);

  constructor(
    @InjectRepository(Shop)
    private readonly shops: Repository<Shop>,
    private readonly crypto: ChannelTokenCryptoService,
    private readonly temu: TemuClientService,
    private readonly config: ConfigService,
  ) {}

  async list(): Promise<ShopPublicView[]> {
    const shops = await this.shops.find({ order: { createdAt: 'DESC' } });
    return shops.map((shop) => this.toPublic(shop));
  }

  async findEntity(id: number): Promise<Shop> {
    const shop = await this.shops.findOne({ where: { id } });
    if (!shop) throw new NotFoundException('店铺不存在');
    return shop;
  }

  async detail(id: number): Promise<ShopPublicView> {
    return this.toPublic(await this.findEntity(id));
  }

  async create(dto: CreateShopDto): Promise<ShopPublicView> {
    if (dto.accessToken && !dto.appSecret && !this.env('TEMU_APP_SECRET')) {
      throw new BadRequestException(
        '填写 access_token 的同时必须提供 app_secret：签名需要 app_secret，二者缺一不可',
      );
    }

    const shop = this.shops.create({
      name: dto.name,
      channel: 'temu',
      region: dto.region,
      mallId: dto.mallId ?? null,
      appKey: dto.appKey ?? this.env('TEMU_APP_KEY') ?? null,
      appSecretCipher: dto.appSecret ? this.crypto.encrypt(dto.appSecret) : null,
      accessTokenCipher: dto.accessToken ? this.crypto.encrypt(dto.accessToken) : null,
      status: dto.accessToken ? 'authorized' : 'pending',
      remark: dto.remark ?? null,
    });

    return this.toPublic(await this.shops.save(shop));
  }

  async update(id: number, dto: UpdateShopDto): Promise<ShopPublicView> {
    const shop = await this.findEntity(id);

    if (dto.name !== undefined) shop.name = dto.name;
    if (dto.region !== undefined) shop.region = dto.region;
    if (dto.mallId !== undefined) shop.mallId = dto.mallId ?? null;
    if (dto.appKey !== undefined) shop.appKey = dto.appKey || null;
    if (dto.remark !== undefined) shop.remark = dto.remark ?? null;
    if (dto.isEnabled !== undefined) shop.isEnabled = dto.isEnabled;

    if (dto.appSecret) {
      shop.appSecretCipher = this.crypto.encrypt(dto.appSecret);
    }
    if (dto.accessToken) {
      shop.accessTokenCipher = this.crypto.encrypt(dto.accessToken);
      shop.status = 'authorized';
      shop.lastError = null;
    }
    if (dto.status !== undefined) shop.status = dto.status;

    return this.toPublic(await this.shops.save(shop));
  }

  async remove(id: number): Promise<{ id: number }> {
    const shop = await this.findEntity(id);
    await this.shops.softDelete(shop.id);
    return { id: shop.id };
  }

  /**
   * 连通性测试：用最轻量的只读接口验证「app_key + app_secret + access_token + host」四者是否都正确。
   * 失败时把错误写回店铺，方便列表页直接看到原因。
   */
  async testConnection(id: number, dto: TestShopConnectionDto): Promise<ShopConnectionResult> {
    const shop = await this.findEntity(id);
    const type = dto.type?.trim() || TEMU_METHODS.orderList;
    const params = dto.params ?? { pageNumber: 1, pageSize: 1 };
    const credentials = this.mockEnabled() ? this.mockCredentials(shop.region) : this.resolveCredentials(shop);

    shop.lastCheckedAt = new Date();
    try {
      const response = await this.temu.call(credentials, type, params);
      shop.status = 'authorized';
      shop.lastError = null;
      await this.shops.save(shop);
      return { ok: true, host: resolveTemuHost(shop.region), type, response };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`店铺 ${shop.id} 连通性测试失败：${message}`);
      shop.lastError = message.slice(0, 500);
      if (AUTH_ERROR_PATTERN.test(message)) shop.status = 'invalid';
      await this.shops.save(shop);
      throw new BadRequestException(`连通性测试失败：${message}`);
    }
  }

  /**
   * 解析实际使用哪套凭据：优先店铺自带的，其次回落到环境变量（单店铺自用最省事的模式）。
   */
  resolveCredentials(shop: Shop): TemuCredentials {
    const appKey = shop.appKey ?? this.env('TEMU_APP_KEY');
    const appSecret = shop.appSecretCipher
      ? this.crypto.decrypt(shop.appSecretCipher)
      : this.env('TEMU_APP_SECRET');
    const accessToken = shop.accessTokenCipher
      ? this.crypto.decrypt(shop.accessTokenCipher)
      : this.env('TEMU_ACCESS_TOKEN');

    if (!appKey || !appSecret) {
      throw new BadRequestException(
        '缺少 app_key / app_secret：请在店铺配置里填写，或设置 TEMU_APP_KEY、TEMU_APP_SECRET 环境变量',
      );
    }
    if (!accessToken) {
      throw new BadRequestException(
        '店铺尚未授权：请到 Temu 卖家中心「系统管理 → 授权管理」获取 access_token 后填入',
      );
    }
    return { appKey, appSecret, accessToken, region: shop.region };
  }

  private mockCredentials(region: ChannelRegion): TemuCredentials {
    return { appKey: 'mock_app_key', appSecret: 'mock_app_secret', accessToken: 'mock_token', region };
  }

  private mockEnabled(): boolean {
    return String(this.config.get<string>('TEMU_MOCK') ?? '').toLowerCase() === 'true';
  }

  private env(key: string): string | undefined {
    const value = this.config.get<string>(key)?.trim();
    return value ? value : undefined;
  }

  private toPublic(shop: Shop): ShopPublicView {
    return {
      id: shop.id,
      name: shop.name,
      channel: shop.channel,
      region: shop.region,
      regionLabel: CHANNEL_REGION_LABELS[shop.region] ?? shop.region,
      host: resolveTemuHost(shop.region),
      mallId: shop.mallId,
      appKey: shop.appKey,
      status: shop.status,
      statusLabel: SHOP_STATUS_LABELS[shop.status] ?? shop.status,
      hasAppSecret: Boolean(shop.appSecretCipher),
      hasAccessToken: Boolean(shop.accessTokenCipher),
      accessTokenTail: this.safeTokenTail(shop),
      tokenExpiresAt: shop.tokenExpiresAt,
      authScopes: shop.authScopes,
      isEnabled: shop.isEnabled,
      lastCheckedAt: shop.lastCheckedAt,
      lastError: shop.lastError,
      remark: shop.remark,
      createdAt: shop.createdAt,
      updatedAt: shop.updatedAt,
    };
  }

  /** 只回显后 4 位，用于让用户确认「填的是哪一条 token」 */
  private safeTokenTail(shop: Shop): string | null {
    if (!shop.accessTokenCipher) return null;
    try {
      const token = this.crypto.decrypt(shop.accessTokenCipher);
      return token.length <= 4 ? '****' : `****${token.slice(-4)}`;
    } catch {
      return null;
    }
  }
}
