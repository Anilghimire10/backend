import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class SwitchBusinessDto {
  @ApiProperty({ description: 'Business to make active' })
  @IsString()
  @MinLength(1)
  businessId!: string;
}

export class SelectBusinessDto {
  @ApiProperty({ description: 'Short-lived token returned by POST /auth/login' })
  @IsString()
  @MinLength(1)
  selectionToken!: string;

  @ApiProperty({ description: 'Business chosen from the returned list' })
  @IsString()
  @MinLength(1)
  businessId!: string;
}
