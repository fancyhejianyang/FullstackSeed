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

export class Ali1688BrowserCaptureDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => Ali1688BrowserCapturedProductDto) items: Ali1688BrowserCapturedProductDto[];
}
