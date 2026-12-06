import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { SelectBusinessDto, SwitchBusinessDto } from './dto/business.dto';
import {
  ResendVerificationDto,
  VerifyEmailDto,
} from './dto/verify-email.dto';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/password.dto';
import { UpdatePreferencesDto } from './dto/preferences.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

// Tighter limit on credential endpoints: 10 attempts / minute per IP.
const CREDENTIAL_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmail(dto.email, dto.code);
  }

  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('resend-verification')
  resendVerification(@Body() dto: ResendVerificationDto) {
    return this.auth.resendVerification(dto.email);
  }

  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  /**
   * Complete sign-in for an account with several businesses when no last
   * active one is recorded. Takes the short-lived token from /login, never an
   * access token.
   */
  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('select-business')
  selectBusiness(@Body() dto: SelectBusinessDto) {
    return this.auth.selectBusiness(dto);
  }

  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Throttle(CREDENTIAL_THROTTLE)
  @Public()
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @ApiBearerAuth()
  @Post('change-password')
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user.userId, dto, user.businessId);
  }

  @ApiBearerAuth()
  @Post('logout')
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user);
  }

  /** Every business the signed-in user can switch to. */
  @ApiBearerAuth()
  @Get('businesses')
  businesses(@CurrentUser() user: AuthUser) {
    return this.auth.listBusinesses(user.userId, user.businessId);
  }

  /** Make another membership active and return a token scoped to it. */
  @ApiBearerAuth()
  @Post('switch-business')
  switchBusiness(@CurrentUser() user: AuthUser, @Body() dto: SwitchBusinessDto) {
    return this.auth.switchBusiness(user, dto);
  }

  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    // `impersonation` tells the shop app to show its read-only banner.
    return {
      ...(await this.auth.me(user.userId, user.businessId)),
      impersonation: user.impersonatedBy ?? null,
    };
  }

  /** Save the signed-in user's UI language (independent of business country). */
  @ApiBearerAuth()
  @Patch('me/preferences')
  updatePreferences(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return this.auth.updatePreferences(user.userId, user.businessId, dto);
  }
}
