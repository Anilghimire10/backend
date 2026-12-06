import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types/auth-user';
import {
  isSubscriptionActive,
  SubscriptionInactiveException,
} from '../../common/subscription';
import { PrincipalCache } from '../../common/principal-cache';
import { suspendedMessage } from '../auth.service';

export interface JwtPayload {
  sub: string; // userId
  businessId: string;
  /** User.tokenVersion at mint time. Stale values are rejected below. */
  tv?: number;
  /**
   * Non-access token minted while choosing which business to enter. It is
   * signed with the same key, so it is rejected here before any principal is
   * loaded; only AuthService.selectBusiness accepts it.
   */
  purpose?: 'business-selection';
  /** A platform admin viewing as this user (read-only). See issueImpersonationToken. */
  imp?: { adminId: string; email: string };
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private prisma: PrismaService,
    private cache: PrincipalCache,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // Validated at boot by validateEnv() — never falls back to a literal.
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  /** Whatever this returns becomes req.user (typed as AuthUser). */
  async validate(payload: JwtPayload): Promise<AuthUser> {
    if (payload.purpose) {
      throw new UnauthorizedException('Invalid access token');
    }
    const principal = await this.principal(payload);
    if (!payload.imp) return principal;

    // "View as owner": still only while the admin who opened it is active. The
    // flag goes on the returned principal, never into the cache, which is
    // keyed by the owner's id and shared with the owner's own sessions.
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: payload.imp.adminId },
      select: { isActive: true },
    });
    if (!admin?.isActive) {
      throw new UnauthorizedException('The admin session that opened this view has ended.');
    }
    return {
      ...principal,
      impersonatedBy: {
        adminId: payload.imp.adminId,
        email: payload.imp.email,
        expiresAt: new Date((payload.exp ?? 0) * 1000).toISOString(),
      },
    };
  }

  private async principal(payload: JwtPayload): Promise<AuthUser> {
    // A cache hit is only usable when the token was minted at the version the
    // entry holds. A mismatch is NOT grounds to reject -- the entry may simply
    // be stale, which is exactly what a freshly-minted token looks like right
    // after a password change. Fall through and let the database decide.
    const cached = this.cache.get(payload.sub, payload.businessId);
    if (cached && (payload.tv ?? 0) === cached.tokenVersion) {
      return cached.user;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        storeId: true,
        isActive: true,
        tokenVersion: true,
      },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User no longer active');
    }
    // A password change bumps tokenVersion, which retires every token minted
    // before it. Tokens issued prior to this field existing carry no `tv`;
    // those are accepted only while the user is still at version 0.
    if ((payload.tv ?? 0) !== user.tokenVersion) {
      throw new UnauthorizedException(
        'Your password was changed. Please sign in again.',
      );
    }

    // The token names the business it was minted for. Access comes from the
    // membership for that business, not from the legacy User fields; this is
    // what makes switching businesses and per-business roles safe.
    const membership = await this.prisma.businessMember.findUnique({
      where: {
        businessId_userId: {
          businessId: payload.businessId,
          userId: user.id,
        },
      },
      include: {
        business: {
          select: {
            isSuspended: true,
            suspendedReason: true,
            isSubscribed: true,
            subscribedTo: true,
          },
        },
        store: { select: { id: true } },
      },
    });
    if (!membership || !membership.isActive) {
      throw new UnauthorizedException('You no longer have access to this business');
    }
    if (membership.business.isSuspended) {
      throw new UnauthorizedException(
        suspendedMessage(membership.business.suspendedReason),
      );
    }
    if (!isSubscriptionActive(membership.business)) {
      throw new SubscriptionInactiveException(membership.business);
    }

    const principal: AuthUser = {
      userId: user.id,
      businessId: membership.businessId,
      // Prefer the membership's store pin over the legacy default so store
      // scoping follows the business being worked in.
      storeId: membership.storeId ?? user.storeId,
      role: membership.role,
      email: user.email,
    };
    this.cache.set(payload.sub, payload.businessId, principal, user.tokenVersion);
    return principal;
  }
}
