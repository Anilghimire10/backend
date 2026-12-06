import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class TranslationDto {
  @ApiProperty({ description: 'BCP-47 language tag, e.g. "ja"', example: 'ja' })
  @IsString()
  @MaxLength(16)
  @Matches(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/, {
    message: 'locale must be a language tag such as "ja" or "en-NP"',
  })
  locale: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class SetTranslationsDto {
  @ApiProperty({ type: [TranslationDto] })
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TranslationDto)
  translations: TranslationDto[];
}

export class ModifierOptionInputDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ default: 0, description: 'Added to the item base price' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  priceDelta?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateModifierGroupDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ default: 0, description: '0 = optional, 1+ = required' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  minSelect?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxSelect?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ type: [ModifierOptionInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ModifierOptionInputDto)
  options?: ModifierOptionInputDto[];
}

/** Group fields only; options are edited through their own endpoints. */
export class UpdateModifierGroupDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  minSelect?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxSelect?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateModifierOptionDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  priceDelta?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateModifierOptionDto extends PartialType(CreateModifierOptionDto) {}

export class SetAvailabilityDto {
  @ApiPropertyOptional({
    description: 'Off the menu entirely at this branch',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  @ApiPropertyOptional({ description: 'Sold out for now', default: false })
  @IsOptional()
  @IsBoolean()
  isSoldOut?: boolean;

  @ApiPropertyOptional({
    description: 'Start of the serving window, "HH:MM" in the store timezone',
    example: '11:00',
  })
  @IsOptional()
  @IsString()
  @Matches(TIME, { message: 'availableFrom must be HH:MM' })
  availableFrom?: string | null;

  @ApiPropertyOptional({
    description: 'End of the serving window, "HH:MM" in the store timezone',
    example: '22:30',
  })
  @IsOptional()
  @IsString()
  @Matches(TIME, { message: 'availableTo must be HH:MM' })
  availableTo?: string | null;

  @ApiPropertyOptional({
    type: [Number],
    description: '0 = Sunday ... 6 = Saturday. Empty means every day.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class SetAvailabilityForStoreDto extends SetAvailabilityDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  storeId: string;
}

export class QueryMenuDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'Menu for this store. Staff pinned to a store always get their own.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  categoryId?: string;

  @ApiPropertyOptional({
    description: 'Language for names/descriptions, e.g. "ja"',
    default: 'en',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  locale?: string;

  @ApiPropertyOptional({
    description: 'Only items currently orderable at the chosen store',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  orderableOnly?: boolean;
}
