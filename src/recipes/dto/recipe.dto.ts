import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';

export class RecipeItemInputDto {
  @ApiProperty({ description: 'Stock-tracked product consumed by the dish' })
  @IsString()
  @MaxLength(64)
  ingredientProductId: string;

  @ApiProperty({
    example: 0.15,
    description: 'Quantity consumed per one unit of the dish',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @ApiPropertyOptional({
    description:
      'Ingredient unit. Must match the ingredient product unit when supplied.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  unit?: string;
}

export class SetRecipeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ type: [RecipeItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => RecipeItemInputDto)
  items: RecipeItemInputDto[];
}

export class QueryRecipesDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional({ description: 'Only recipes for this dish' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  productId?: string;
}

export class RecipeUsageQueryDto {
  @ApiPropertyOptional({
    description: 'ISO timestamp; defaults to 30 days ago',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO timestamp; defaults to now' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional({ description: 'Only this dish' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  productId?: string;
}

export class RecipeCostQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;
}
