import { Body, Controller, Delete, Get, Param, Post, Put, UseInterceptors } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';

/** 删除类接口的 ID 列表校验：1..200 个正整数，超出与妙手开放接口限制一致 */
function requirePositiveIntIds(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length) throw new BadRequestException('请提供要删除的 ID 列表');
  if (value.length > 200) throw new BadRequestException('单次最多删除 200 条');
  const ids = value.map((item) => Number(item));
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) throw new BadRequestException('ID 列表必须为正整数');
  return ids;
}
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor';
import {
  AiTransformDto,
  CreateCollectBoxDto,
  PublishDto,
} from './dto/miaoshou-temu-full.dto';
import { MiaoshouClientService } from './miaoshou-client.service';
import { MiaoshouTemuFullService } from './miaoshou-temu-full.service';
import { MiaoshouTemuTemplateService, type TemuTemplateInput } from './miaoshou-temu-template.service';

@ApiTags('MiaoshouTemuFull')
@ApiBearerAuth()
@Controller('channels/miaoshou/temu-full')
export class MiaoshouController {
  constructor(
    private readonly client: MiaoshouClientService,
    private readonly service: MiaoshouTemuFullService,
    private readonly templates: MiaoshouTemuTemplateService,
  ) {}

  @Get('connection')
  @RequirePermissions('Sourcing.read')
  connection() { return { configured: this.client.isConfigured() }; }

  @Post('public-collect-box/list') @RequirePermissions('Sourcing.read')
  publicItems(@Body() body: Record<string, unknown>) { return this.service.publicItems(body); }
  @Post('public-collect-box/detail') @RequirePermissions('Sourcing.read')
  publicDetail(@Body() body: Record<string, unknown>) { return this.service.publicDetail(body); }
  @Post('public-collect-box/claim') @RequirePermissions('Sourcing.update')
  claimPublic(@Body() body: Record<string, unknown>) { return this.service.claimPublic(body); }
  @Post('public-collect-box/delete') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '批量删除公共采集箱产品' })
  deletePublicItems(@Body() body: { commonCollectBoxDetailIds?: unknown }) {
    const ids = requirePositiveIntIds(body?.commonCollectBoxDetailIds);
    return this.service.deletePublicItems({ commonCollectBoxDetailIds: ids });
  }

  @Post('shops') @RequirePermissions('Sourcing.read') @ApiOperation({ summary: '获取妙手店铺列表' })
  shops(@Body() body: Record<string, unknown>) { return this.service.shops(body); }
  @Post('collect-box/list') @RequirePermissions('Sourcing.read') @ApiOperation({ summary: '读取 Temu 全托采集箱' })
  items(@Body() body: Record<string, unknown>) { return this.service.items(body); }
  @Post('collect-box/delete') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '批量删除 Temu 全托采集箱产品' })
  deleteItems(@Body() body: { detailIds?: unknown }) {
    const ids = requirePositiveIntIds(body?.detailIds);
    return this.service.deleteItems({ detailIds: ids });
  }
  @Post('categories') @RequirePermissions('Sourcing.read')
  categories(@Body() body: Record<string, unknown>) { return this.service.categories(body); }
  @Post('categories/search') @RequirePermissions('Sourcing.read') @ApiOperation({ summary: '按名称或类目 ID 检索妙手末级类目' })
  searchCategories(@Body() body: { keyword?: string; limit?: number }) {
    return this.service.searchLeafCategories(String(body?.keyword ?? ''), Number(body?.limit) || 20);
  }
  @Post('category-rules') @RequirePermissions('Sourcing.read')
  categoryRules(@Body() body: Record<string, unknown>) { return this.service.categoryRules(body); }
  @Post('item-options') @RequirePermissions('Sourcing.read')
  itemOptions(@Body() body: Record<string, unknown>) { return this.service.itemOptions(body); }
  @Get('origin-options') @RequirePermissions('Sourcing.read') @ApiOperation({ summary: '产地字典（国家 + 省份，省份为妙手地区 ID）' })
  originOptions() { return this.service.originOptionList(); }

  @Post('ai/transform') @RequirePermissions('Sourcing.aiGenerate') @ApiOperation({ summary: '用项目 AI 配置将货源资料转换为 Temu 全托格式' })
  transform(@Body() body: AiTransformDto) {
    return this.service.transformToTemu(body);
  }
  @Post('ai/process-image-url') @RequirePermissions('Sourcing.aiGenerate') @ApiOperation({ summary: '将采集商品图送入项目图生图任务' })
  processImageUrl(@Body() body: { imageUrl: string; aiConfigId: number; prompt: string }, @CurrentUser('userId') userId: number) {
    return this.service.startImageToImage(body, userId);
  }
  @Post('collect-box/create') @RequirePermissions('Sourcing.create')
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('miaoshou.collectBox.create', 600)
  @ApiOperation({ summary: '写入妙手 Temu 全托采集箱（带 Idempotency-Key 时幂等）' })
  create(@Body() body: CreateCollectBoxDto) { return this.service.createWithPriceCheck({ ...body }); }
  @Post('collect-box/save-shop') @RequirePermissions('Sourcing.update')
  saveShop(@Body() body: Record<string, unknown>) { return this.service.saveShop(body); }
  @Post('collect-box/save-site') @RequirePermissions('Sourcing.update')
  saveSite(@Body() body: Record<string, unknown>) { return this.service.saveSite(body); }
  @Post('publish') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '发布全托采集箱商品到店铺后台（shopIds + detailIds）' })
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('miaoshou.publish', 600)
  publish(@Body() body: PublishDto) { return this.service.publishChecked({ ...body }); }
  @Post('publish-wait') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '发布并轮询妙手发布记录，返回每个商品真实结果' })
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('miaoshou.publishWait', 600)
  publishWait(@Body() body: PublishDto) { return this.service.publishAndWait({ ...body }); }
  @Post('publish-records') @RequirePermissions('Sourcing.read')
  publishRecords(@Body() body: Record<string, unknown>) { return this.service.publishRecords(body); }
  @Post('images/upload-link') @RequirePermissions('Sourcing.create')
  uploadImage(@Body() body: Record<string, unknown>) { return this.service.uploadImage(body); }

  @Get('templates') @RequirePermissions('Sourcing.read') @ApiOperation({ summary: '读取 Temu 全托 AI 模板（服务端共享）' })
  listTemplates() { return this.templates.list(); }
  @Put('templates') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '整表保存 AI 模板' })
  saveTemplates(@Body() body: { templates?: TemuTemplateInput[]; activeId?: string }) { return this.templates.bulkSave(body ?? {}); }
  @Post('templates/:id/activate') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '切换当前生效模板' })
  activateTemplate(@Param('id') id: string) { return this.templates.activate(id); }
  @Delete('templates/:id') @RequirePermissions('Sourcing.update') @ApiOperation({ summary: '删除模板' })
  removeTemplate(@Param('id') id: string) { return this.templates.remove(id); }
}
