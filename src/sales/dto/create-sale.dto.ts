import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { PaymentMethod } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsPositive,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SaleItemModifierDto {
  @ApiProperty({ description: 'Modifier option chosen for this line' })
  @IsString()
  @MaxLength(64)
  optionId: string;

  @ApiPropertyOptional({ default: 1, description: 'How many of this option' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  quantity?: number;
}

/**
 * A modifier exactly as it was recorded when a dining order was placed.
 * Trusted internal callers (checkout from an open check) send this instead of
 * `modifiers`, so a menu edit between ordering and payment cannot reprice the
 * guest's food or reject an option that has since been removed.
 */
export class SaleItemModifierSnapshotDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  groupId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  groupName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  optionId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  optionName: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  priceDelta?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  quantity?: number;
}

/** One tender handed over on a split bill. */
export class SalePaymentDto {
  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiProperty({ example: 50 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;
}

export class SaleItemDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  productId: string;

  @ApiProperty({ example: 2, description: 'May be fractional for weighed goods' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  quantity: number;

  @ApiPropertyOptional({ description: 'Defaults to the product selling price' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitPrice?: number;

  @ApiPropertyOptional({ description: 'Per-line discount amount', default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Serial/IMEI of each unit being sold. Required for serialised products at checkout (a held cart may omit them).',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serials?: string[];

  @ApiPropertyOptional({
    type: [SaleItemModifierDto],
    description: 'Restaurant modifiers chosen for this line, with prices snapshotted',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SaleItemModifierDto)
  modifiers?: SaleItemModifierDto[];

  @ApiPropertyOptional({
    type: [SaleItemModifierSnapshotDto],
    description:
      'Modifiers already recorded on a dining order. Internal checkout only; ' +
      'wins over `modifiers` and is not revalidated against the live menu.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SaleItemModifierSnapshotDto)
  snapshotModifiers?: SaleItemModifierSnapshotDto[];

  @ApiPropertyOptional({ description: 'Restaurant line note, e.g. "no onions"' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ description: 'Restaurant seat number' })
  @IsOptional()
  @IsInt()
  @Min(1)
  seat?: number;

  @ApiPropertyOptional({
    description:
      'Tax rate already recorded on a dining order. Internal checkout only; ' +
      'keeps a mid-check tax-rate change from repricing the guest.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  snapshotTaxRate?: number;
}

export class CreateSaleDto {
  @ApiPropertyOptional({ description: 'Defaults to the cashier\'s store' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  customerId?: string;

  @ApiPropertyOptional({
    description:
      'Which open till this sale belongs to. Only needed when more than one ' +
      'is open at the store and an owner or manager has picked one; ' +
      'otherwise the server resolves it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  shiftId?: string;

  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.CASH })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ description: 'Amount tendered; defaults to total' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amountPaid?: number;

  @ApiPropertyOptional({ description: 'Bill-level discount amount', default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number;

  @ApiPropertyOptional({
    description: 'Restaurant service charge, added after tax',
    default: 0,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  serviceCharge?: number;

  @ApiPropertyOptional({
    description: 'Takeaway packaging fee, added after tax',
    default: 0,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  packagingFee?: number;

  @ApiPropertyOptional({ description: 'Tip, added after tax', default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  tip?: number;

  @ApiPropertyOptional({
    type: [SalePaymentDto],
    description:
      'Several tenders for one bill (equal split). Their sum is what was paid now.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalePaymentDto)
  payments?: SalePaymentDto[];

  @ApiPropertyOptional({
    description: 'Dining check this sale settles. Internal checkout only.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  diningSessionId?: string;

  @ApiPropertyOptional({ description: 'Pharmacy: prescription reference' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  prescriptionRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiProperty({ type: [SaleItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items: SaleItemDto[];
}
