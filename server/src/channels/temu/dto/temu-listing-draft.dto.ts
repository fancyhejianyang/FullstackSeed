import { IsInt, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateTemuListingDraftDto {
  @IsInt() @Min(1) sourceProductId: number;
  @IsInt() @Min(1) shopId: number;
}

export class UpdateTemuListingDraftDto {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsString() @MaxLength(100) categoryId?: string | null;
  @IsOptional() @IsObject() listingData?: Record<string, unknown>;
}

export class QueryTemuListingDraftDto {
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) pageSize?: number;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() keyword?: string;
}
