import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  CHANNEL_REGION_LABELS,
  CHANNEL_REGIONS,
  SHOP_STATUS_LABELS,
  SHOP_STATUSES,
  TEMU_HOSTS,
} from '../channels.constants';
import { CreateShopDto, TestShopConnectionDto, UpdateShopDto } from './dto/shop.dto';
import { ShopsService } from './shops.service';

@ApiTags('ChannelShops')
@ApiBearerAuth()
@Controller()
export class ShopsController {
  constructor(
    private readonly shopsService: ShopsService,
    private readonly config: ConfigService,
  ) {}

  @Get('channels/meta')
  @ApiOperation({ summary: '渠道字典：站点、状态、各站点 host、凭据获取指引' })
  meta() {
    return {
      channels: [{ key: 'temu', label: 'Temu 卖家中心' }],
      regions: CHANNEL_REGIONS.map((region) => ({
        value: region,
        label: CHANNEL_REGION_LABELS[region],
        host: TEMU_HOSTS[region],
      })),
      statuses: SHOP_STATUSES.map((status) => ({
        value: status,
        label: SHOP_STATUS_LABELS[status],
      })),
      mockEnabled:
        String(this.config.get<string>('TEMU_MOCK') ?? '').toLowerCase() === 'true',
      credentialGuide: [
        '登录 Temu 卖家中心（跨境店为 agentseller.temu.com，欧盟为 agentseller-eu.temu.com，本本店为 seller.temu.com）',
        '进入「服务市场 → 自研应用管理」，拿到 App Key 与 App Secret',
        '进入「系统管理 → 授权管理」，选择该应用并勾选所需权限，生成 access_token',
        '把三个值填到本页，点「测试连接」；返回订单数据即表示接入成功',
      ],
      note: 'access_token 按店铺签发，多店铺要分别授权；权限在授权时勾选，后续新增发货等权限需重新授权',
    };
  }

  @Get('shops')
  @RequirePermissions('Shop.read')
  @ApiOperation({ summary: '渠道店铺列表' })
  list() {
    return this.shopsService.list();
  }

  @Get('shops/:id')
  @RequirePermissions('Shop.read')
  @ApiOperation({ summary: '店铺详情（凭据仅回显后四位）' })
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.shopsService.detail(id);
  }

  @Post('shops')
  @RequirePermissions('Shop.create')
  @ApiOperation({ summary: '新增渠道店铺' })
  create(@Body() dto: CreateShopDto) {
    return this.shopsService.create(dto);
  }

  @Patch('shops/:id')
  @RequirePermissions('Shop.update')
  @ApiOperation({ summary: '修改店铺或更新凭据' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateShopDto) {
    return this.shopsService.update(id, dto);
  }

  @Delete('shops/:id')
  @RequirePermissions('Shop.delete')
  @ApiOperation({ summary: '删除店铺（软删除）' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.shopsService.remove(id);
  }

  @Post('shops/:id/test-connection')
  @RequirePermissions('Shop.update')
  @ApiOperation({ summary: '连通性测试：验证凭据与站点 host 是否正确' })
  testConnection(@Param('id', ParseIntPipe) id: number, @Body() dto: TestShopConnectionDto) {
    return this.shopsService.testConnection(id, dto);
  }
}
