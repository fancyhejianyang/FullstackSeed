import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CreateTemuListingDraftDto, QueryTemuListingDraftDto, UpdateTemuListingDraftDto } from './dto/temu-listing-draft.dto';
import { TemuListingDraftService } from './temu-listing-draft.service';

@ApiTags('TemuListingDrafts')
@ApiBearerAuth()
@Controller('channels/temu/listing-drafts')
export class TemuListingDraftsController {
  constructor(private readonly drafts: TemuListingDraftService) {}

  @Get()
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '查询 Temu 刊登草稿' })
  list(@Query() query: QueryTemuListingDraftDto) { return this.drafts.list(query); }

  @Get(':id')
  @RequirePermissions('Sourcing.read')
  findOne(@Param('id', ParseIntPipe) id: number) { return this.drafts.findOne(id); }

  @Post()
  @RequirePermissions('Sourcing.create')
  @ApiOperation({ summary: '从 1688 货源生成 Temu 刊登草稿' })
  create(@Body() dto: CreateTemuListingDraftDto) { return this.drafts.createFromSource(dto); }

  @Patch(':id')
  @RequirePermissions('Sourcing.update')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTemuListingDraftDto) { return this.drafts.update(id, dto); }

  @Post(':id/submit-review')
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '校验并提交人工审核' })
  submitReview(@Param('id', ParseIntPipe) id: number) { return this.drafts.submitReview(id); }

  @Post(':id/approve')
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '审核通过刊登草稿' })
  approve(@Param('id', ParseIntPipe) id: number) { return this.drafts.approve(id); }
}
