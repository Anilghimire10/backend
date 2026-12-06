import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { BusinessType, EmailTokenType, Prisma, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { MailService } from '../mail/mail.service';
import { AuditService } from '../audit/audit.service';
import {
  isSubscriptionActive,
  SubscriptionInactiveException,
  subscriptionSummary,
  trialEndsAt,
} from '../common/subscription';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { SelectBusinessDto, SwitchBusinessDto } from './dto/business.dto';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/password.dto';
import { UpdatePreferencesDto } from './dto/preferences.dto';
import { TX_OPTS } from '../common/prisma-tx';
import { AuthUser } from '../common/types/auth-user';
import { normalizeEmail } from '../common/email';
import { PrincipalCache } from '../common/principal-cache';
import {
  countryProfile,
  defaultCapabilityRows,
} from '../common/business-profile';

const CODE_TTL_MS = 15 * 60 * 1000; // verify/reset codes live 15 minutes
/**
 * Wrong guesses allowed per issued code before it is burned. A 6-digit code
 * is 1-in-a-million per try, so this is what makes guessing it infeasible --
 * the per-IP throttle alone doesn't, since an attacker can spread the
 * attempts across addresses.
 */
const MAX_CODE_ATTEMPTS = 5;

/** What a suspended business's users are told, with the admin's reason if given. */
export const suspendedMessage = (reason?: string | null) =>
  reason
    ? `This business has been suspended: ${reason}. Please contact support.`
    : 'This business has been suspended. Please contact support.';

/** Business columns needed to decide whether a session may enter it. */
const membershipBusinessSelect = {
  id: true,
  name: true,
  type: true,
  currency: true,
  timezone: true,
  isSuspended: true,
  suspendedReason: true,
  isSubscribed: true,
  subscribedTo: true,
} satisfies Prisma.BusinessSelect;

/** The user columns both sign-in and token renewal depend on. */
type UserForSession = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  tokenVersion: number;
  lastActiveBusinessId: string | null;
  locale?: string | null;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private mail: MailService,
    private audit: AuditService,
    private principals: PrincipalCache,
    private settings: SettingsService,
  ) {}

  /**
   * Sign up a brand-new business. Creates, in one transaction:
   *  - the Business (tenant)
   *  - a default "Main Store"
   *  - the first user as OWNER (unverified)
   * Then emails a verification code. Login is blocked until the email is verified.
   */
  async register(dto: RegisterDto) {
    // Invite-only (admin panel → Settings): shops are created from the panel.
    const { signupOpen } = await this.settings.get();
    if (!signupOpen) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'SIGNUP_CLOSED',
        message: 'New sign-ups are by invitation only at the moment. Contact us to get an account.',
      });
    }
    if (!dto.country) {
      throw new BadRequestException('Choose a country (Nepal or Japan) before signing up');
    }
    const profile = countryProfile(dto.country);
    const trialDays = await this.settings.trialDays();
    const email = normalizeEmail(dto.email);
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new ConflictException('Email already in use');

    const passwordHash = await argon2.hash(dto.password);

    const result = await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.create({
        data: {
          name: dto.businessName,
          type: dto.businessType ?? BusinessType.OTHER,
          country: dto.country,
          timezone: profile.timezone,
          ...(dto.salesModel ? { salesModel: dto.salesModel } : {}),
          currency: (dto.currency ?? profile.currency).toUpperCase(),
          // Every signup starts on a trial; an admin extends it once paid.
          subscribedTo: trialEndsAt(trialDays),
        },
      });
      const capabilities = defaultCapabilityRows(business.type);
      if (capabilities.length) {
        await tx.businessCapability.createMany({
          data: capabilities.map((c) => ({ businessId: business.id, ...c })),
        });
      }
      const store = await tx.store.create({
        data: { businessId: business.id, name: 'Main Store' },
      });
      const user = await tx.user.create({
        data: {
          businessId: business.id,
          storeId: store.id,
          email,
          name: dto.name,
          passwordHash,
          role: UserRole.OWNER,
          lastActiveBusinessId: business.id,
        },
      });
      // The membership is what sign-in and authorization resolve against.
      await tx.businessMember.create({
        data: {
          businessId: business.id,
          userId: user.id,
          role: UserRole.OWNER,
          storeId: store.id,
        },
      });
      return { business, user };
    }, TX_OPTS);

    const code = await this.issueCode(
      result.user.id,
      EmailTokenType.EMAIL_VERIFY,
    );
    // The account is already committed above -- a mail outage must not turn
    // this into a 500 that strands an unverifiable, unretryable account.
    // The user can always hit "resend code" once mail is working again.
    await this.sendMailBestEffort(() =>
      this.mail.sendVerificationCode(email, dto.name, code),
    );

    return {
      message: 'Account created. Check your email for a verification code.',
      email,
    };
  }

  /**
   * Fire a transactional email without letting a delivery failure become an
   * unhandled 500 in the caller -- log it and move on. Used anywhere the
   * surrounding side effect (account creation, code issuance) has already
   * happened and can't be un-done by an email provider being down.
   */
  private async sendMailBestEffort(send: () => Promise<unknown>) {
    try {
      await send();
    } catch (err) {
      this.logger.error('Failed to send email', err as Error);
    }
  }

  /**
   * Confirm the emailed code, mark the account verified, and log the user in.
   *
   * The code is checked unconditionally. It used to be checked only when the
   * account was still unverified -- the whole block sat inside
   * `if (!user.emailVerified)` while issueToken() ran either way -- so for any
   * account that had already been verified the check was skipped and a token
   * was handed back regardless of what code was sent. This endpoint is
   * @Public(), so knowing an email address was enough to get a working
   * session for it, OWNER accounts included.
   *
   * A verified account never has an outstanding EMAIL_VERIFY code (register
   * issues one, and resendVerification() declines to issue another once
   * verified), so consumeCode() finds nothing to claim and it now fails the
   * same way a wrong code does -- deliberately with the same message, since a
   * distinct "already verified" would let an anonymous caller enumerate which
   * addresses hold accounts.
   */
  async verifyEmail(rawEmail: string, code: string) {
    const email = normalizeEmail(rawEmail);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new BadRequestException('Invalid or expired code');

    const ok = await this.consumeCode(
      user.id,
      EmailTokenType.EMAIL_VERIFY,
      code,
    );
    if (!ok) throw new BadRequestException('Invalid or expired code');

    if (!user.emailVerified) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: true },
      });
    }

    return this.beginSession(user, undefined, true);
  }

  /** Re-send a verification code. Always responds the same way (no enumeration). */
  async resendVerification(rawEmail: string) {
    const email = normalizeEmail(rawEmail);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user && !user.emailVerified) {
      const code = await this.issueCode(user.id, EmailTokenType.EMAIL_VERIFY);
      // Best-effort: a mail failure must respond identically to the
      // "no such account" branch above, or the endpoint becomes an
      // account-enumeration oracle (200 vs 500 by email existence).
      await this.sendMailBestEffort(() =>
        this.mail.sendVerificationCode(email, user.name, code),
      );
    }
    return { message: 'If that account exists, a new code has been sent.' };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(dto.email) },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) throw new UnauthorizedException('Invalid credentials');
    if (!user.emailVerified) {
      throw new UnauthorizedException(
        'Please verify your email before signing in.',
      );
    }

    // The active business comes from a membership; the password check above
    // is global to the user. If there is no recorded choice and more than one
    // business is available, the caller gets a short-lived selection token
    // instead of an access token.
    return this.beginSession(user);
  }

  /** Start a password reset. Always responds the same way (no enumeration). */
  async forgotPassword(dto: ForgotPasswordDto) {
    const email = normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user && user.isActive) {
      const code = await this.issueCode(user.id, EmailTokenType.PASSWORD_RESET);
      // Best-effort, same enumeration-safety reasoning as resendVerification.
      await this.sendMailBestEffort(() =>
        this.mail.sendPasswordReset(email, user.name, code),
      );
    }
    return {
      message: 'If that account exists, a reset code has been sent.',
    };
  }

  /** Complete a password reset with the emailed code. */
  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(dto.email) },
    });
    if (!user) throw new BadRequestException('Invalid or expired code');

    const ok = await this.consumeCode(
      user.id,
      EmailTokenType.PASSWORD_RESET,
      dto.code,
    );
    if (!ok) throw new BadRequestException('Invalid or expired code');

    const passwordHash = await argon2.hash(dto.password);
    // Bumping tokenVersion signs out every session that was already running —
    // the whole point of a reset is that whoever else had the old password
    // (or a token minted under it) loses access now, not in seven days.
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    // The cached principal still carries the old tokenVersion; leaving it
    // would let the just-retired token keep matching it until the TTL lapsed.
    this.principals.evict(user.id);
    return { message: 'Password updated. You can now sign in.' };
  }

  /** Change password for the signed-in user (requires the current password). */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    activeBusinessId?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    const valid = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!valid) throw new BadRequestException('Current password is incorrect');

    const passwordHash = await argon2.hash(dto.newPassword);
    // Same invalidation as a reset: every other session this user had is now
    // dead. Their *current* one would be too, so hand back a fresh token
    // minted at the new version for the client to swap in.
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    this.principals.evict(userId);
    return {
      message: 'Password changed.',
      ...(await this.beginSession(updated, activeBusinessId)),
    };
  }

  /**
   * Sign out the current user. JWTs are stateless, so there is no server-side
   * session to destroy — the client simply discards its token. We record an
   * audit event to mirror `auth.login`.
   */
  logout(user: AuthUser) {
    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'auth.logout',
      entity: 'auth',
      summary: 'Signed out',
    });
    return { message: 'Signed out.' };
  }

  /**
   * The businesses this user can enter, with the role and store they hold in
   * each. Used by the account picker and the business switcher.
   */
  async listBusinesses(userId: string, activeBusinessId?: string) {
    const memberships = await this.prisma.businessMember.findMany({
      where: { userId, isActive: true },
      include: {
        business: { select: membershipBusinessSelect },
        store: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => ({
      businessId: m.businessId,
      business: m.business,
      role: m.role,
      storeId: m.storeId,
      store: m.store,
      isActive: m.isActive,
      isCurrent: m.businessId === activeBusinessId,
    }));
  }

  /**
   * Switch the caller's active business and hand back a token scoped to it.
   * The membership row is the authority for role and store, so the new token
   * can never inherit the previous business's permissions.
   */
  async switchBusiness(actor: AuthUser, dto: SwitchBusinessDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        tokenVersion: true,
        lastActiveBusinessId: true,
        isActive: true,
        locale: true,
      },
    });
    if (!user || !user.isActive) throw new UnauthorizedException();

    const membership = await this.prisma.businessMember.findUnique({
      where: {
        businessId_userId: {
          businessId: dto.businessId,
          userId: actor.userId,
        },
      },
      include: { business: { select: membershipBusinessSelect } },
    });
    if (!membership || !membership.isActive) {
      throw new ForbiddenException('You do not have access to that business');
    }
    this.assertBusinessActive(membership.business);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastActiveBusinessId: membership.businessId },
    });
    void this.audit.record({
      businessId: membership.businessId,
      userId: user.id,
      userName: user.name,
      action: 'business.switch',
      entity: 'business',
      entityId: membership.businessId,
      summary: `Switched active business to ${membership.business.name}`,
    });
    return this.issueToken(user, membership);
  }

  /**
   * Finish sign-in when the account has several businesses and none was
   * recorded. The selection token proves the password was just checked but is
   * not a usable access token (JwtStrategy rejects its purpose).
   */
  async selectBusiness(dto: SelectBusinessDto) {
    let payload: { sub?: string; tv?: number; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync(dto.selectionToken);
    } catch {
      throw new UnauthorizedException(
        'That business selection has expired. Please sign in again.',
      );
    }
    if (payload.purpose !== 'business-selection' || !payload.sub) {
      throw new UnauthorizedException('Invalid business selection token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        tokenVersion: true,
        lastActiveBusinessId: true,
        isActive: true,
        emailVerified: true,
        locale: true,
      },
    });
    if (!user || !user.isActive || !user.emailVerified) {
      throw new UnauthorizedException('Invalid business selection token');
    }
    if ((payload.tv ?? 0) !== user.tokenVersion) {
      throw new UnauthorizedException('Please sign in again.');
    }

    const membership = await this.prisma.businessMember.findUnique({
      where: {
        businessId_userId: {
          businessId: dto.businessId,
          userId: user.id,
        },
      },
      include: { business: { select: membershipBusinessSelect } },
    });
    if (!membership || !membership.isActive) {
      throw new ForbiddenException('You do not have access to that business');
    }
    this.assertBusinessActive(membership.business);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastActiveBusinessId: membership.businessId },
    });
    void this.audit.record({
      businessId: membership.businessId,
      userId: user.id,
      userName: user.name,
      action: 'auth.login',
      entity: 'auth',
      summary: 'Signed in',
    });
    return this.issueToken(user, membership);
  }

  /** Save the signed-in user's language, independent of business country. */
  async updatePreferences(
    userId: string,
    businessId: string,
    dto: UpdatePreferencesDto,
  ) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: dto.locale === undefined ? {} : { locale: dto.locale },
      select: { id: true, name: true, email: true, locale: true },
    });
    const membership = await this.prisma.businessMember.findUnique({
      where: { businessId_userId: { businessId, userId } },
      include: { business: { select: { country: true } } },
    });
    const fallback = membership?.business.country
      ? countryProfile(membership.business.country).locale
      : 'en';
    return { ...user, effectiveLocale: user.locale ?? fallback };
  }

  async me(userId: string, activeBusinessId: string) {
    const [user, membership] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        include: { store: true },
      }),
      this.prisma.businessMember.findUnique({
        where: {
          businessId_userId: { businessId: activeBusinessId, userId },
        },
        include: { business: true, store: true },
      }),
    ]);
    if (!user || !membership || !membership.isActive) {
      throw new UnauthorizedException();
    }
    const { passwordHash, ...safe } = user;

    // Billing/platform-admin fields are deliberately withheld from every
    // role except OWNER/MANAGER, matching the @Roles(OWNER, MANAGER) gate
    // on GET /business -- otherwise this endpoint hands any CASHIER/
    // STOCK_KEEPER the same subscription/suspension data that route
    // withholds from them. The role is the membership's, not the legacy
    // user column, so it reflects the business currently in use.
    const canSeeAdminFields =
      membership.role === UserRole.OWNER || membership.role === UserRole.MANAGER;
    const business = canSeeAdminFields
      ? membership.business
      : (({ isSubscribed, subscribedTo, isSuspended, suspendedReason, ...rest }) => rest)(
          membership.business,
        );

    const capabilityRows = await this.prisma.businessCapability.findMany({
      where: { businessId: membership.businessId, enabled: true },
      select: { key: true },
      orderBy: { key: 'asc' },
    });
    // The user's own language wins; otherwise the business country's locale,
    // then English. Formatting carries the store's timezone so dates and
    // receipts agree with the branch the staff member is standing in.
    const effectiveLocale =
      user.locale ??
      (membership.business.country
        ? countryProfile(membership.business.country).locale
        : 'en');
    const result: Record<string, unknown> = {
      ...safe,
      businessId: membership.businessId,
      role: membership.role,
      storeId: membership.storeId ?? user.storeId,
      store: membership.store ?? user.store,
      business,
      // Enabled feature switches, for the shop app's navigation and route
      // guards. Shared code checks rows, not Business.type.
      capabilities: capabilityRows.map((c) => c.key),
      countryProfile: membership.business.country
        ? countryProfile(membership.business.country)
        : null,
      effectiveLocale,
      formatting: {
        locale: effectiveLocale,
        timezone: membership.store?.timezone ?? membership.business.timezone,
        currency: membership.store?.currency ?? membership.business.currency,
      },
    };

    // Where the subscription stands, for the shop app's trial / renewal
    // banner. Owners and managers only, same as the raw fields above: they
    // are the ones who can act on it.
    if (canSeeAdminFields) {
      const paymentCount = await this.prisma.subscriptionPayment.count({
        where: { businessId: membership.businessId },
      });
      result.subscription = subscriptionSummary(
        membership.business,
        paymentCount,
      );
    }
    return result;
  }

  // ----- One-time code helpers -----

  private hash(code: string) {
    return createHash('sha256').update(code).digest('hex');
  }

  /**
   * Generate a 6-digit code, invalidate prior unused ones, and persist its
   * hash. Public so the admin panel's support tools issue codes the same way.
   *
   * randomInt, not Math.random: this guards password resets, and Math.random
   * is a predictable PRNG that is explicitly not for anything security-bearing.
   */
  async issueCode(userId: string, type: EmailTokenType) {
    const code = String(randomInt(100000, 1000000));
    await this.prisma.emailToken.updateMany({
      where: { userId, type, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    await this.prisma.emailToken.create({
      data: {
        userId,
        type,
        codeHash: this.hash(code),
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    // Outside production, put the code where a developer can actually read it.
    // Only the hash is stored, so with no deliverable mailbox there is
    // otherwise no way to complete a verify/reset flow locally. Guarded hard:
    // logging a live credential on a real deployment is not a trade worth
    // making, and hosted log aggregators keep these lines for a long time.
    if (process.env.NODE_ENV !== 'production') {
      this.logger.warn(`[dev] ${type} code for user ${userId}: ${code}`);
    }
    return code;
  }

  /**
   * Validate a code and mark it consumed. Returns false if invalid/expired.
   *
   * The consume is a conditional updateMany rather than a find-then-update:
   * the `consumedAt: null` guard is evaluated against the row's live, locked
   * value at UPDATE time, so two requests racing with the same code produce
   * one winner (count 1) and one loser (count 0) instead of both succeeding.
   *
   * A wrong guess is counted against the outstanding code, and the code is
   * burned once MAX_CODE_ATTEMPTS is reached — otherwise the only limit on
   * guessing 6 digits is a per-IP throttle.
   */
  private async consumeCode(
    userId: string,
    type: EmailTokenType,
    code: string,
  ) {
    const now = new Date();
    const claimed = await this.prisma.emailToken.updateMany({
      where: {
        userId,
        type,
        codeHash: this.hash(code),
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: MAX_CODE_ATTEMPTS },
      },
      data: { consumedAt: now },
    });
    if (claimed.count > 0) return true;

    // Wrong (or already-spent) code: charge the attempt to whatever live code
    // this user currently holds, so repeated guessing burns it.
    await this.prisma.emailToken.updateMany({
      where: {
        userId,
        type,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { attempts: { increment: 1 } },
    });
    return false;
  }

  /**
   * A short-lived, read-only session as a shop's owner, for a platform admin
   * ("view as owner"). The `imp` claim is what makes it read-only and what the
   * strategy re-checks on every request: the admin must still be active.
   * Signed with the shop's own key, so it is an ordinary shop token in every
   * other respect -- including being revoked by the owner's password change.
   */
  issueImpersonationToken(
    owner: { id: string; businessId: string; tokenVersion: number },
    admin: { adminId: string; email: string },
    minutes = 30,
  ) {
    const token = this.jwt.sign(
      {
        sub: owner.id,
        businessId: owner.businessId,
        tv: owner.tokenVersion,
        imp: { adminId: admin.adminId, email: admin.email },
      },
      { expiresIn: `${minutes}m` },
    );
    return { token, expiresAt: new Date(Date.now() + minutes * 60_000) };
  }

  /**
   * Resolve the business a session should enter. Resumes the recorded choice
   * when it is still an active membership; otherwise a single membership is
   * used. With several choices and no valid recorded one, a selection token is
   * returned so the user can pick — no access token is minted.
   */
  private async beginSession(
    user: UserForSession,
    preferredBusinessId?: string,
    audit = false,
  ) {
    const memberships = await this.prisma.businessMember.findMany({
      where: { userId: user.id, isActive: true },
      include: { business: { select: membershipBusinessSelect } },
      orderBy: { createdAt: 'asc' },
    });
    if (!memberships.length) {
      throw new UnauthorizedException(
        'You do not have access to any active business. Contact support.',
      );
    }

    const preferred = preferredBusinessId ?? user.lastActiveBusinessId;
    const membership =
      memberships.find((m) => m.businessId === preferred) ??
      (memberships.length === 1 ? memberships[0] : null);

    if (!membership) {
      return {
        requiresBusinessSelection: true as const,
        selectionToken: this.selectionToken(user),
        businesses: memberships.map((m) => ({
          businessId: m.businessId,
          name: m.business.name,
          type: m.business.type,
          currency: m.business.currency,
          role: m.role,
          storeId: m.storeId,
        })),
      };
    }

    this.assertBusinessActive(membership.business);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastActiveBusinessId: membership.businessId },
    });
    if (audit) {
      void this.audit.record({
        businessId: membership.businessId,
        userId: user.id,
        userName: user.name,
        action: 'auth.login',
        entity: 'auth',
        summary: 'Signed in',
      });
    }
    return this.issueToken(user, membership);
  }

  /** Short-lived proof of a completed password check, for business selection. */
  private selectionToken(user: UserForSession) {
    return this.jwt.sign(
      {
        sub: user.id,
        tv: user.tokenVersion,
        purpose: 'business-selection' as const,
      },
      { expiresIn: '10m' },
    );
  }

  private assertBusinessActive(business: {
    isSuspended: boolean;
    suspendedReason: string | null;
    isSubscribed: boolean;
    subscribedTo: Date | null;
  }) {
    if (business.isSuspended) {
      throw new UnauthorizedException(
        suspendedMessage(business.suspendedReason),
      );
    }
    if (!isSubscriptionActive(business)) {
      throw new SubscriptionInactiveException(business);
    }
  }

  private issueToken(
    user: Pick<
      UserForSession,
      'id' | 'email' | 'name' | 'tokenVersion' | 'locale'
    >,
    membership: { businessId: string; role: UserRole },
  ) {
    const accessToken = this.jwt.sign({
      sub: user.id,
      businessId: membership.businessId,
      tv: user.tokenVersion,
    });
    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: membership.role,
        businessId: membership.businessId,
        locale: user.locale ?? null,
      },
    };
  }
}
