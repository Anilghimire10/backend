import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/**
 * Per-user preferences. Language is independent of the business country: a
 * Japanese-locale cashier can work in a Nepali shop, and the receipt still
 * uses the shop's country rules.
 */
export class UpdatePreferencesDto {
  @ApiPropertyOptional({
    example: 'ja-JP',
    description:
      'BCP-47 language tag. Null clears the preference and falls back to the country profile, then English.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @Matches(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/, {
    message: 'locale must be a language tag such as "en" or "ja-JP"',
  })
  locale?: string | null;
}
