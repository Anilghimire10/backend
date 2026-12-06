import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { KitchenTicketStatus } from '@prisma/client';

export class CreateStationDto {
  @ApiPropertyOptional({
    description: "Branch the station belongs to; defaults to the caller's store",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiProperty({ example: 'Grill' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 'GRILL' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  code?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({
    description:
      'Printer this station fires to (KOT/BOT). Null clears the mapping and ' +
      'leaves the station on the kitchen display only.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  printerId?: string | null;
}

export class UpdateStationDto extends PartialType(CreateStationDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QueryStationsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;
}

export class SetStationProductsDto {
  @ApiProperty({
    type: [String],
    description:
      'Menu products that fire to this station. Replaces the station’s list; ' +
      'a product already routed to another station at this branch is moved.',
  })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  productIds: string[];
}

export class QueryTicketsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  stationId?: string;

  @ApiPropertyOptional({
    description:
      'One status, or "active" for everything still on the pass. Defaults to active.',
    example: 'active',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sessionId?: string;
}

export class SetTicketStatusDto {
  @ApiProperty({ enum: KitchenTicketStatus })
  @IsEnum(KitchenTicketStatus)
  status: KitchenTicketStatus;

  @ApiPropertyOptional({ description: 'Required when voiding a ticket' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
