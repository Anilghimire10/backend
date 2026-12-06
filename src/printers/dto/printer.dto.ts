import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { PrinterConnection, PrinterRole } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreatePrinterDto {
  @ApiPropertyOptional({
    description: "Branch the printer belongs to; defaults to the caller's store",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiProperty({ example: 'Kitchen printer' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ enum: PrinterRole, default: PrinterRole.RECEIPT })
  @IsOptional()
  @IsEnum(PrinterRole)
  role?: PrinterRole;

  @ApiPropertyOptional({
    enum: PrinterConnection,
    default: PrinterConnection.NETWORK,
  })
  @IsOptional()
  @IsEnum(PrinterConnection)
  connection?: PrinterConnection;

  @ApiPropertyOptional({
    description: 'Network IP/hostname, or a Bluetooth/USB device identifier',
    example: '192.168.1.51',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  host?: string | null;

  @ApiPropertyOptional({ default: 9100, description: 'Raw TCP port' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number | null;

  @ApiPropertyOptional({
    description: 'ESC_POS, EPSON_EPOS or STAR_CLOUDPRNT',
    default: 'ESC_POS',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  protocol?: string;

  @ApiPropertyOptional({ enum: [58, 80], default: 80 })
  @IsOptional()
  @Type(() => Number)
  @IsIn([58, 80])
  paperWidth?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  copies?: number;

  @ApiPropertyOptional({
    default: true,
    description: 'Print automatically on send / sale completion',
  })
  @IsOptional()
  @IsBoolean()
  autoPrint?: boolean;
}

export class UpdatePrinterDto extends PartialType(CreatePrinterDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QueryPrintersDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @ApiPropertyOptional({ enum: PrinterRole })
  @IsOptional()
  @IsEnum(PrinterRole)
  role?: PrinterRole;
}
