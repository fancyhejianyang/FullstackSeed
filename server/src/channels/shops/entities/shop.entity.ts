import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import type { ChannelKey, ChannelRegion, ShopStatus } from '../../channels.constants';

/**
 * 渠道店铺：一个店铺 = 一个平台账号 + 一个站点 + 一套凭据。
 *
 * 关键点：access_token 是「按店铺」的，不是按开发者账号的。
 * 同一家公司开两家 Temu 店，两个 token 互不通用，所以凭据必须挂在店铺上。
 */
@Entity('channel_shops')
export class Shop extends BaseEntity {
  @Index('IDX_channel_shops_channel')
  @Column({ type: 'varchar', length: 24, default: 'temu' })
  channel: ChannelKey;

  @Index('IDX_channel_shops_name')
  @Column({ type: 'varchar', length: 120 })
  name: string;

  /** 决定调用哪套 host：us / eu / global */
  @Column({ type: 'varchar', length: 16, default: 'us' })
  region: ChannelRegion;

  /** 平台侧的店铺 ID，用于对账与去重 */
  @Column({ type: 'varchar', length: 80, nullable: true })
  mallId: string | null;

  /** 自研应用的 app_key，可以明文保存和展示（它会出现在授权链接里） */
  @Column({ type: 'varchar', length: 160, nullable: true })
  appKey: string | null;

  /** app_secret 密文，永不出库、永不返回前端 */
  @Column({ type: 'text', nullable: true })
  appSecretCipher: string | null;

  /** access_token 密文，同样永不出库 */
  @Column({ type: 'text', nullable: true })
  accessTokenCipher: string | null;

  @Column({ type: 'timestamp', nullable: true })
  tokenExpiresAt: Date | null;

  /** 卖家授权时勾选的权限范围，决定哪些接口可用 */
  @Column({ type: 'simple-json', nullable: true })
  authScopes: string[] | null;

  @Index('IDX_channel_shops_status')
  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: ShopStatus;

  @Column({ type: 'timestamp', nullable: true })
  lastCheckedAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  lastError: string | null;

  @Column({ type: 'text', nullable: true })
  remark: string | null;

  @Column({ type: 'tinyint', default: true })
  isEnabled: boolean;
}
