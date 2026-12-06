import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  DiningSessionStatus,
  DiningSessionType,
  PaymentMethod,
  TableStatus,
} from '@prisma/client';
import {
  SaleItemDto,
  SalePaymentDto,
} from '../../sales/dto/create-sale.dto';

export class CreateTableDto {
  @ApiPropertyOptional({
    description: "Branch the table belongs to; defaults to the caller's store",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiProperty({ example: 'T1' })
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  code: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ default: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  seats?: number;

  @ApiPropertyOptional({ description: 'Floor/section name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  room?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateTableDto extends PartialType(CreateTableDto) {
  @ApiPropertyOptional({ enum: TableStatus })
  @IsOptional()
  @IsEnum(TableStatus)
  status?: TableStatus;

  @ApiPropertyOptional()
  @IsOptional()
  isActive?: boolean;
}

export class QueryTablesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;
}

export class OpenSessionDto {
  @ApiPropertyOptional({ description: "Defaults to the caller's store" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional({
    description: 'Required for a dine-in session; must be free',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tableId?: string;

  @ApiPropertyOptional({ enum: DiningSessionType, default: DiningSessionType.DINE_IN })
  @IsOptional()
  @IsEnum(DiningSessionType)
  type?: DiningSessionType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  guestCount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class UpdateSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  guestCount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class MoveSessionDto {
  @ApiProperty({ description: 'Table the check should move to' })
  @IsString()
  @MaxLength(64)
  tableId: string;

  @ApiProperty({ description: 'Why the check moved (kept in the audit log)' })
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason: string;
}

export class CombineSessionDto {
  @ApiProperty({ description: 'Open session whose items are absorbed' })
  @IsString()
  @MaxLength(64)
  sourceSessionId: string;

  @ApiProperty({ description: 'Why the checks were combined' })
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason: string;
}

export class AddSessionItemsDto {
  @ApiProperty({ type: [SaleItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items: SaleItemDto[];
}

export class VoidOrderItemDto {
  @ApiProperty({ description: 'Why the item was voided' })
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason: string;
}

export class CloseSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class QuerySessionsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional({ enum: DiningSessionStatus })
  @IsOptional()
  @IsEnum(DiningSessionStatus)
  status?: DiningSessionStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tableId?: string;
}

/** One check line in an item split; quantity defaults to the whole line. */
export class SplitItemDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  orderItemId: string;

  @ApiPropertyOptional({ description: 'Portion of the line being paid' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;
}

/** One payer's share in an item split. */
export class SplitGroupDto {
  @ApiProperty({ type: [SplitItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SplitItemDto)
  items: SplitItemDto[];

  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.CASH })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ description: 'Amount tendered for this share' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amountPaid?: number;

  @ApiPropertyOptional({
    type: [SalePaymentDto],
    description: 'Several tenders for this payer (cash + card)',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SalePaymentDto)
  payments?: SalePaymentDto[];

  @ApiPropertyOptional({ description: 'Customer to carry any unpaid share' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  customerId?: string;
}

export class CheckoutSessionDto {
  @ApiPropertyOptional({
    enum: ['FULL', 'EQUAL', 'ITEM'],
    default: 'FULL',
    description:
      'FULL pays the whole check; EQUAL divides it into parts paid together; ' +
      'ITEM creates one sale per payer group.',
  })
  @IsOptional()
  @IsIn(['FULL', 'EQUAL', 'ITEM'])
  mode?: 'FULL' | 'EQUAL' | 'ITEM';

  @ApiPropertyOptional({
    description: 'Number of equal parts (EQUAL mode)',
    default: 2,
  })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(100)
  parts?: number;

  @ApiPropertyOptional({
    type: [SplitGroupDto],
    description: 'Payer groups (ITEM mode)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SplitGroupDto)
  groups?: SplitGroupDto[];

  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.CASH })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ description: 'Amount tendered on the whole check' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amountPaid?: number;

  @ApiPropertyOptional({
    type: [SalePaymentDto],
    description: 'Several tenders for the whole check (equal split)',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SalePaymentDto)
  payments?: SalePaymentDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  customerId?: string;

  @ApiPropertyOptional({ description: 'Bill-level discount', default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  serviceCharge?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  packagingFee?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  tip?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  shiftId?: string;
}

export class SplitPreviewDto {
  @ApiPropertyOptional({ enum: ['FULL', 'EQUAL', 'ITEM'], default: 'FULL' })
  @IsOptional()
  @IsIn(['FULL', 'EQUAL', 'ITEM'])
  mode?: 'FULL' | 'EQUAL' | 'ITEM';

  @ApiPropertyOptional({ default: 2 })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(100)
  parts?: number;

  @ApiPropertyOptional({
    type: [SplitGroupDto],
    description: 'Only the item lists are used in a preview',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SplitGroupDto)
  groups?: SplitGroupDto[];

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  serviceCharge?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  packagingFee?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  tip?: number;
}

export class SplitReportQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;
}
