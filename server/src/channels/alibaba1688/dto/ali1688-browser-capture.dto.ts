import { ArrayMaxSize, IsArray, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ValidateNested } from 'class-validator';

export class CreateAli1688BrowserTokenDto {
  @IsString() @MaxLength(80) name: string;
}

export class Ali1688BrowserCapturedProductDto {
  @IsString() @Matches(/^\d{1,30}$/) offerId: string;
  @IsString() @MaxLength(500) title: string;
  @IsString() @MaxLength(1000) detailUrl: string;
  @IsOptional() @IsString() @MaxLength(1000) imageUrl?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1_000_000_000) price?: number;
  @IsOptional() @IsString() @MaxLength(8) currency?: string;
  @IsOptional() @IsObject() sourceSnapshot?: Record<string, unknown>;
}

/**
 * 采集端身份。
 *
 * 同一套后端会被多个浏览器（Edge / Chrome…）同时回传，令牌可以复用，
 * 但必须能看出「这次采集来自哪台机器的哪个浏览器」，否则两个浏览器的记录会混成一片。
 */
export class Ali1688CollectorClientDto {
  @IsOptional() @IsString() @MaxLength(40) browser?: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
  @IsOptional() @IsString() @MaxLength(64) clientId?: string;
  @IsOptional() @IsString() @MaxLength(20) extensionVersion?: string;
}

export class Ali1688BrowserCaptureDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => Ali1688BrowserCapturedProductDto) items: Ali1688BrowserCapturedProductDto[];

  /** 旧版插件不传，保持兼容。 */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => Ali1688CollectorClientDto) client?: Ali1688CollectorClientDto;
}
