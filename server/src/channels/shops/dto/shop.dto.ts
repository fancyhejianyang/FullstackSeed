import { PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { CHANNEL_REGIONS, SHOP_STATUSES } from '../../channels.constants';
import type { ChannelRegion, ShopStatus } from '../../channels.constants';

export class CreateShopDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsIn(CHANNEL_REGIONS)
  region: ChannelRegion;

  @IsString()
  @MaxLength(80)
  @IsOptional()
  mallId?: string;

  @IsString()
  @MaxLength(160)
  @IsOptional()
  appKey?: string;

  /** 只写不读：落库前加密，接口永远不会把明文返回 */
  @IsString()
  @IsOptional()
  appSecret?: string;

  /** 只写不读：卖家中心「授权管理」里复制出来的 access_token */
  @IsString()
  @IsOptional()
  accessToken?: string;

  @IsString()
  @IsOptional()
  remark?: string;
}

export class UpdateShopDto extends PartialType(CreateShopDto) {
  @IsIn(SHOP_STATUSES)
  @IsOptional()
  status?: ShopStatus;

  @IsBoolean()
  @IsOptional()
  isEnabled?: boolean;
}

export class TestShopConnectionDto {
  /** 默认调用订单列表，这是最轻量的只读接口 */
  @IsString()
  @IsOptional()
  type?: string;

  @IsObject()
  @IsOptional()
  params?: Record<string, unknown>;
}
