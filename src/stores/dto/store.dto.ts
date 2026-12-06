import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  MinLength,
  Validate,
} from 'class-validator';
import { IsIanaTimezone } from '../../common/validators/is-iana-timezone';

export class CreateStoreDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  @MinLength(2)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  // Branch overrides. Omit to inherit the business; send null to clear an
  // override and fall back to the business value again.
  @ApiPropertyOptional({
    description: 'Branch currency. Omit/null to inherit the business.',
  })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string | null;

  @ApiPropertyOptional({
    description: 'Branch IANA timezone. Omit/null to inherit the business.',
  })
  @IsOptional()
  @IsString()
  @Validate(IsIanaTimezone)
  timezone?: string | null;

  @ApiPropertyOptional({
    description: 'Branch tax master switch. Omit/null to inherit.',
  })
  @IsOptional()
  @IsBoolean()
  taxEnabled?: boolean | null;

  @ApiPropertyOptional({
    description: 'Branch tax-inclusive pricing. Omit/null to inherit.',
  })
  @IsOptional()
  @IsBoolean()
  taxInclusive?: boolean | null;

  @ApiPropertyOptional({
    description: 'Branch receipt header. Omit/null to inherit.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  receiptHeader?: string | null;

  @ApiPropertyOptional({
    description: 'Branch receipt footer. Omit/null to inherit.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  receiptFooter?: string | null;

  @ApiPropertyOptional({
    description: 'Show the tax registration number on this branch receipts.',
  })
  @IsOptional()
  @IsBoolean()
  receiptShowTaxId?: boolean | null;
}

export class UpdateStoreDto extends PartialType(CreateStoreDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
