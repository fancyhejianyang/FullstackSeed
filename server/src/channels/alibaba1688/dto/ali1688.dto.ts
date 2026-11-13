import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ALI1688_COUNTRIES,
  ALI1688_FILTERS,
  ALI1688_MAX_PAGE_SIZE,
  ALI1688_SORT_FIELDS,
} from '../ali1688-endpoints';
// 装饰器签名里引用的类型必须用 import type，否则 isolatedModules + emitDecoratorMetadata 会报 TS1272
import type { Ali1688CountryCode } from '../ali1688-endpoints';

const COUNTRY_CODES = ALI1688_COUNTRIES.map((item) => item.code) as unknown as string[];
const FILTER_CODES = ALI1688_FILTERS.map((item) => item.code) as unknown as string[];
const SORT_FIELDS = ALI1688_SORT_FIELDS as unknown as string[];

/** 分页 + 站点，列表类接口共用 */
export class Ali1688PageQueryDto {
  @IsOptional()
  @IsIn(COUNTRY_CODES, { message: `country 只能是 ${COUNTRY_CODES.join(' / ')}（不支持 zh）` })
  country?: Ali1688CountryCode;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  beginPage?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(ALI1688_MAX_PAGE_SIZE, { message: `pageSize 最大 ${ALI1688_MAX_PAGE_SIZE}` })
  pageSize?: number;
}

export class Ali1688KeywordSearchDto extends Ali1688PageQueryDto {
  @IsString()
  @IsNotEmpty({ message: 'keyword 不能为空' })
  @MaxLength(100)
  keyword: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  categoryId?: number;

  /** 多选筛选，逗号分隔；也接受数组 */
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  filter?: string | string[];

  @IsOptional()
  @IsIn(SORT_FIELDS, { message: `sortField 只能是 ${SORT_FIELDS.join(' / ')}` })
  sortField?: (typeof ALI1688_SORT_FIELDS)[number];

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';

  @IsOptional()
  @Type(() => Number)
  @Min(0)
  priceStart?: number;

  @IsOptional()
  @Type(() => Number)
  @Min(0)
  priceEnd?: number;
}

export class Ali1688ImageSearchDto extends Ali1688PageQueryDto {
  /**
   * 图片地址。1688 站内图（alicdn.com）成功率最高，外链图可能命中率偏低。
   * 与 imageId 二选一。
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageAddress?: string;

  /** 由「上传图片」接口换取；与 imageAddress 二选一 */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  imageId?: string;

  @IsOptional()
  @Type(() => Number)
  categoryId?: number;
}

export class Ali1688CategoryQueryDto {
  /**
   * 0 表示取一级类目；传父类目 ID 则返回其子类目。
   * 默认 0，即「类目列表」。
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  categoryId?: number;

  @IsOptional()
  @IsIn(COUNTRY_CODES)
  country?: Ali1688CountryCode;
}

export class Ali1688CategorySearchDto {
  @IsString()
  @IsNotEmpty({ message: 'keyword 不能为空' })
  @MaxLength(60)
  keyword: string;

  @IsOptional()
  @IsIn(COUNTRY_CODES)
  country?: Ali1688CountryCode;
}

export class Ali1688ProductDetailDto {
  @Type(() => Number)
  @IsInt({ message: 'offerId 必须是数字' })
  @Min(1)
  offerId: number;

  @IsOptional()
  @IsIn(COUNTRY_CODES)
  country?: Ali1688CountryCode;
}

export class Ali1688SellerSearchDto extends Ali1688PageQueryDto {
  @IsString()
  @IsNotEmpty({ message: 'sellerOpenId 不能为空' })
  @MaxLength(120)
  sellerOpenId: string;
}

export class Ali1688ImageUploadDto {
  /** base64 图片内容（可带 data:image/xxx;base64, 前缀） */
  @IsString()
  @IsNotEmpty({ message: 'imageBase64 不能为空' })
  imageBase64: string;
}

export { FILTER_CODES };
