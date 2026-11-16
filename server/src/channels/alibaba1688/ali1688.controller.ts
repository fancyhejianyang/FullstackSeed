import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, ParseIntPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

/** 批量删除的 ID 列表校验 */
function requirePositiveIntIds(value: unknown, max: number): number[] {
  if (!Array.isArray(value) || !value.length) throw new BadRequestException('请提供要删除的 ID 列表');
  if (value.length > max) throw new BadRequestException(`单次最多删除 ${max} 条`);
  const ids = value.map((item) => Number(item));
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) throw new BadRequestException('ID 列表必须为正整数');
  return ids;
}
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { Ali1688SearchService } from './ali1688-search.service';
import { Ali1688CollectionService } from './ali1688-collection.service';
import { Ali1688BrowserTokenService } from './ali1688-browser-token.service';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CreateAli1688BrowserTokenDto, Ali1688BrowserCaptureDto } from './dto/ali1688-browser-capture.dto';
import {
  Ali1688CategoryQueryDto,
  Ali1688CategorySearchDto,
  Ali1688ImageSearchDto,
  Ali1688ImageUploadDto,
  Ali1688KeywordSearchDto,
  Ali1688ProductDetailDto,
  Ali1688SellerSearchDto,
} from './dto/ali1688.dto';

/**
 * 1688 货源能力接口。
 *
 * 设计上把「能力边界」也做成接口（/capabilities）：
 * 九个功能里只有六个有官方接口，评论搜索平台没开放、类目搜索和站点列表是降级实现。
 * 前端据此决定哪些按钮可用、哪些要显示「暂不支持」，而不是让用户点了才发现报错。
 */
@ApiTags('Alibaba1688')
@ApiBearerAuth()
@Controller('channels/1688')
export class Ali1688Controller {
  constructor(private readonly service: Ali1688SearchService, private readonly collection: Ali1688CollectionService, private readonly browserTokens: Ali1688BrowserTokenService) {}

  @Get('browser-tokens')
  @RequirePermissions('Sourcing.read')
  browserTokensList(@CurrentUser() user: AuthUser) { return this.browserTokens.list(user.userId); }

  @Post('browser-tokens')
  @RequirePermissions('Sourcing.create')
  createBrowserToken(@Body() body: CreateAli1688BrowserTokenDto, @CurrentUser() user: AuthUser) { return this.browserTokens.create(user.userId, body.name); }

  @Delete('browser-tokens/:id')
  @RequirePermissions('Sourcing.update')
  revokeBrowserToken(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) { return this.browserTokens.revoke(user.userId, id); }

  @Public()
  @Post('collections/browser-import')
  async importFromBrowser(@Headers('x-1688-collector-token') token: string, @Body() body: Ali1688BrowserCaptureDto) {
    await this.browserTokens.authenticate(token, this.describeClient(body?.client));
    if (!Array.isArray(body?.items)) return { saved: 0 };
    return this.collection.collectFromBrowser(body.items, body?.client);
  }

  /**
   * 插件「测试连接」用：只验令牌与连通性，不写任何数据。
   * 多浏览器场景下先在这里确认两个浏览器都能连上同一套后端。
   * 来源标签走查询参数（HTTP 头只允许 ASCII，中文设备名会被浏览器直接拒绝）。
   */
  @Public()
  @Get('collector/ping')
  async pingCollector(@Headers('x-1688-collector-token') token: string, @Query('client') clientLabel?: string) {
    const info = await this.browserTokens.authenticate(token, this.describeClient(undefined, clientLabel));
    return { ok: true, tokenName: info.name, tokenPrefix: info.tokenPrefix, serverTime: new Date().toISOString() };
  }

  /** 浏览器 + 设备名合成可读来源，例如「Edge · 办公室电脑」 */
  private describeClient(client?: { browser?: string; deviceName?: string }, rawLabel?: string) {
    const browser = (client?.browser ?? '').trim();
    const device = (client?.deviceName ?? '').trim();
    const header = this.decodeLabel(rawLabel).trim();
    const label = browser && device && device !== browser
      ? `${browser} · ${device}`
      : (device || browser || header);
    return label ? label.slice(0, 120) : null;
  }

  private decodeLabel(value?: string) {
    if (!value) return '';
    try { return decodeURIComponent(value); } catch { return value; }
  }

  @Get('collections/products')
  @RequirePermissions('Sourcing.read')
  collectedProducts(@Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.collection.listProducts(Number(page) || 1, Number(pageSize) || 20);
  }

  @Post('collections/products')
  @RequirePermissions('Sourcing.create')
  collectProducts(@Body() body: { items: import('./ali1688-search.service').SourcingProductSummary[] }) {
    return this.collection.collect(body.items ?? [], 'manual');
  }

  @Delete('collections/products/:id')
  @RequirePermissions('Sourcing.update')
  removeCollectedProduct(@Param('id', ParseIntPipe) id: number) {
    return this.collection.removeProduct(id);
  }

  /** Excel 批量导入采集库：列名不固定，按别名识别表头；入库与插件同一条去重路径 */
  @Post('collections/import-excel')
  @RequirePermissions('Sourcing.create')
  @ApiOperation({ summary: 'Excel 批量导入 1688 采集库（支持采购助手导出的商品表）' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  importExcel(@UploadedFile() file?: { buffer?: Buffer; originalname?: string }) {
    if (!file?.buffer?.length) throw new BadRequestException('请上传 Excel 文件');
    if (!/\.xlsx$/i.test(file.originalname ?? '')) {
      throw new BadRequestException('只支持 .xlsx 文件；.xls 请先用 Excel 另存为 .xlsx');
    }
    return this.collection.importFromExcel(file.buffer);
  }

  @Post('collections/products/batch-delete')
  @RequirePermissions('Sourcing.update')
  removeCollectedProducts(@Body() body: { ids?: unknown }) {
    const ids = requirePositiveIntIds(body?.ids, 500);
    return this.collection.removeProducts(ids);
  }

  @Get('collections/rules')
  @RequirePermissions('Sourcing.read')
  collectionRules() { return this.collection.listRules(); }

  @Get('collections/runs')
  @RequirePermissions('Sourcing.read')
  collectionRuns() { return this.collection.listRuns(); }

  @Post('collections/rules')
  @RequirePermissions('Sourcing.create')
  createCollectionRule(@Body() body: { name: string; keyword: string; country?: string; intervalMinutes?: number }) {
    return this.collection.createRule(body);
  }

  @Post('collections/rules/:id/active')
  @RequirePermissions('Sourcing.update')
  setCollectionRule(@Body() body: { isActive: boolean }, @Param('id', ParseIntPipe) id: number) {
    return this.collection.setRuleActive(id, body.isActive);
  }

  @Get('capabilities')
  @ApiOperation({ summary: '能力矩阵：官方支持 / 降级实现 / 不支持' })
  capabilities() {
    return this.service.getCapabilities();
  }

  @Get('sites')
  @ApiOperation({ summary: '站点（语言市场）列表' })
  sites() {
    return this.service.getSites();
  }

  @Get('filters')
  @ApiOperation({ summary: '搜索筛选条件字典' })
  filters() {
    return this.service.getFilters();
  }

  @Post('categories')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '类目列表：categoryId=0 取一级，传父 ID 取子级' })
  categories(@Body() dto: Ali1688CategoryQueryDto) {
    return this.service.listCategories(dto);
  }

  @Post('categories/search')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '类目搜索（降级实现：由商品搜索结果的类目聚合）' })
  searchCategories(@Body() dto: Ali1688CategorySearchDto) {
    return this.service.searchCategories(dto);
  }

  @Post('products/search')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '商品搜索 / 关键词搜索' })
  searchProducts(@Body() dto: Ali1688KeywordSearchDto) {
    return this.service.searchByKeyword(dto);
  }

  @Post('products/image-search')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '商品图搜：传 imageAddress 或 imageId' })
  searchByImage(@Body() dto: Ali1688ImageSearchDto) {
    return this.service.searchByImage(dto);
  }

  @Post('products/detail')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '商品详情（单次一个 offerId）' })
  productDetail(@Body() dto: Ali1688ProductDetailDto) {
    return this.service.getProductDetail(dto);
  }

  @Post('sellers/search')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '店铺搜索：按 sellerOpenId 拉店铺在售商品' })
  searchSeller(@Body() dto: Ali1688SellerSearchDto) {
    return this.service.searchBySeller(dto);
  }

  @Post('images/upload')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '上传图片换取 imageId（供图搜使用）' })
  uploadImage(@Body() dto: Ali1688ImageUploadDto) {
    return this.service.uploadImage(dto);
  }
}
