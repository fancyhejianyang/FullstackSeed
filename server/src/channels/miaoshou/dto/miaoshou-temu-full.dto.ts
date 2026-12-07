import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * Temu 全托相关写接口的入参校验。
 *
 * 注意：全局 ValidationPipe 开了 `whitelist: true`，**DTO 没声明的字段会被丢掉**。
 * 新增字段时务必同步加到这里，否则前端传了也会被静默移除。
 */

export class AttributeDefaultDto {
  @Type(() => Number)
  @IsInt({ message: 'attributeDefaults.pid 必须是整数' })
  @Min(1, { message: 'attributeDefaults.pid 必须大于 0' })
  pid: number;

  @Type(() => Number)
  @IsInt({ message: 'attributeDefaults.vid 必须是整数' })
  @Min(1, { message: 'attributeDefaults.vid 必须大于 0' })
  vid: number;
}

export class DefaultPackageDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'defaultPackage.length 必须是数字（cm）' })
  length?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'defaultPackage.width 必须是数字（cm）' })
  width?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'defaultPackage.height 必须是数字（cm）' })
  height?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'defaultPackage.weight 必须是数字（g）' })
  weight?: number;
}

export class AiTransformDto {
  @Type(() => Number)
  @IsInt({ message: 'aiConfigId 必须是整数' })
  @Min(1, { message: '请选择可用的 AI 配置' })
  aiConfigId: number;

  /** 货源资料：结构随来源类型变化（妙手采集箱 / 1688 采集库），整体校验即可 */
  @IsObject({ message: 'sourceData 必须是对象' })
  sourceData: Record<string, unknown>;

  @IsOptional()
  @IsIn(['miaoshou', 'ali1688'], { message: 'sourceType 只能是 miaoshou 或 ali1688' })
  sourceType?: 'miaoshou' | 'ali1688';

  @IsOptional()
  @IsArray({ message: 'imageUrls 必须是数组' })
  @ArrayMaxSize(20, { message: 'imageUrls 最多 20 张' })
  @IsString({ each: true, message: 'imageUrls 只能包含字符串' })
  imageUrls?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'shopId 必须是整数' })
  shopId?: number;

  @IsOptional()
  @IsString({ message: 'site 必须是字符串' })
  site?: string;

  @IsOptional()
  @IsString({ message: 'categoryId 必须是字符串' })
  categoryId?: string;

  @IsOptional()
  @IsString({ message: 'titleRule 必须是字符串' })
  titleRule?: string;

  @IsOptional()
  @IsArray({ message: 'titleLength 必须是数组' })
  @ArrayMinSize(2, { message: 'titleLength 需要 [最小, 最大] 两个值' })
  @ArrayMaxSize(2, { message: 'titleLength 需要 [最小, 最大] 两个值' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'titleLength 只能是整数' })
  titleLength?: [number, number];

  @IsOptional()
  @IsString({ message: 'imagePrompt 必须是字符串' })
  imagePrompt?: string;

  @IsOptional()
  @IsString({ message: 'originCountry 必须是字符串' })
  originCountry?: string;

  @IsOptional()
  @IsString({ message: 'originProvince 必须是字符串' })
  originProvince?: string;

  @IsOptional()
  @IsArray({ message: 'attributeDefaults 必须是数组' })
  @ArrayMaxSize(200, { message: 'attributeDefaults 最多 200 条' })
  @ValidateNested({ each: true })
  @Type(() => AttributeDefaultDto)
  attributeDefaults?: AttributeDefaultDto[];

  @IsOptional()
  @IsArray({ message: 'selectedPids 必须是数组' })
  @ArrayMaxSize(200, { message: 'selectedPids 最多 200 条' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'selectedPids 只能包含整数' })
  selectedPids?: number[];

  @IsOptional()
  @IsObject({ message: 'defaultPackage 必须是对象' })
  @ValidateNested()
  @Type(() => DefaultPackageDto)
  defaultPackage?: DefaultPackageDto;
}

/**
 * 写入妙手全托采集箱。
 *
 * 只校验外层：`siteCollectItemInfo` 内部是妙手契约字段（几百个），
 * 交给服务端的写入前校验与妙手接口报错兜底，不在这里逐字段白名单。
 */
export class CreateCollectBoxDto {
  @IsObject({ message: '缺少 siteCollectItemInfo' })
  siteCollectItemInfo: Record<string, unknown>;
}

export class PublishDto {
  @IsArray({ message: 'shopIds 必须是数组' })
  @ArrayMinSize(1, { message: '至少选择一个发布店铺' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'shopIds 只能包含整数' })
  shopIds: number[];

  @IsArray({ message: 'detailIds 必须是数组' })
  @ArrayMinSize(1, { message: '至少选择一个待发布商品' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'detailIds 只能包含整数' })
  detailIds: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'waitMs 必须是整数' })
  waitMs?: number;
}
