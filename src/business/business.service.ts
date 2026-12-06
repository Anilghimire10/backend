import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BusinessType, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { trialEndsAt } from '../common/subscription';
import { TX_OPTS } from '../common/prisma-tx';
import {
  countryProfile,
  defaultCapabilityRows,
} from '../common/business-profile';
import {
  CreateBusinessDto,
  UpdateBusinessDto,
  UpdateCapabilityDto,
} from './business.controller';

@Injectable()
export class BusinessService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private settings: SettingsService,
  ) {}

  /**
   * Open another business for an existing owner. Creates the tenant, its
   * first store and the caller's OWNER membership in one transaction, so the
   * business can never exist without someone able to enter it. The new tenant
   * starts on the same trial as a fresh signup.
   */
  async createForOwner(userId: string, dto: CreateBusinessDto) {
    const owner = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, isActive: true },
    });
    if (!owner?.isActive) throw new NotFoundException('User not found');

    if (!dto.country) {
      throw new BadRequestException('Choose a country (Nepal or Japan)');
    }
    const profile = countryProfile(dto.country);
    const trialDays = await this.settings.trialDays();
    const result = await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.create({
        data: {
          name: dto.name,
          type: dto.type ?? BusinessType.OTHER,
          country: dto.country,
          timezone: dto.timezone ?? profile.timezone,
          currency: (dto.currency ?? profile.currency).toUpperCase(),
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
        data: {
          businessId: business.id,
          name: dto.storeName ?? 'Main Store',
        },
      });
      const membership = await tx.businessMember.create({
        data: {
          businessId: business.id,
          userId: owner.id,
          role: UserRole.OWNER,
          storeId: store.id,
        },
      });
      return { business, store, membership };
    }, TX_OPTS);

    void this.audit.record({
      businessId: result.business.id,
      userId: owner.id,
      userName: owner.name,
      action: 'business.create',
      entity: 'business',
      entityId: result.business.id,
      summary: `Created business ${result.business.name}`,
    });
    return result;
  }

  /** All capability rows for a business, with disabled ones included. */
  listCapabilities(businessId: string) {
    return this.prisma.businessCapability.findMany({
      where: { businessId },
      orderBy: { key: 'asc' },
    });
  }

  /** Turn one capability on or off. Upsert so an older tenant gains the row. */
  async updateCapability(businessId: string, dto: UpdateCapabilityDto) {
    await this.get(businessId);
    return this.prisma.businessCapability.upsert({
      where: {
        businessId_key: { businessId, key: dto.key },
      },
      update: { enabled: dto.enabled },
      create: { businessId, key: dto.key, enabled: dto.enabled },
    });
  }

  async get(businessId: string) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });
    if (!business) throw new NotFoundException('Business not found');
    return business;
  }

  async update(businessId: string, dto: UpdateBusinessDto) {
    await this.get(businessId);
    // Moving to another country re-defaults the currency and timezone the
    // same way onboarding does, unless this request sets them explicitly.
    // Otherwise a business could end up in Japan still charging USD.
    const profile = dto.country ? countryProfile(dto.country) : null;
    return this.prisma.business.update({
      where: { id: businessId },
      data: {
        ...dto,
        ...(profile && !dto.currency ? { currency: profile.currency } : {}),
        ...(profile && !dto.timezone ? { timezone: profile.timezone } : {}),
        ...(dto.currency ? { currency: dto.currency.toUpperCase() } : {}),
      },
    });
  }

  /**
   * Full export of a tenant's data, streamed as NDJSON (owner download).
   * Passwords are never included.
   *
   * This used to be thirteen `findMany()` calls with no `take:` between them,
   * awaited together and serialised into one JSON object: the whole tenant in
   * the API process's heap, twice over once `JSON.stringify` ran, and a
   * response the client had to buffer whole before it could write a byte of
   * it. A shop with a few years of sales behind it is the one that most needs
   * a backup and the one most likely to take the process down asking for it.
   *
   * Now each table is walked in pages and each row is written as its own line
   * as soon as it is read, so peak memory is one page rather than one tenant,
   * and the download starts immediately. One line per row, each tagged with
   * the table it came from:
   *
   *     {"table":"product","row":{...}}
   *
   * NDJSON rather than a JSON array because an array has to be closed: a
   * stream that dies halfway through leaves a file no parser will touch,
   * whereas a truncated NDJSON file is every row up to the failure, each one
   * still readable on its own. The `_meta` first line carries the format
   * version so a reader can tell what it is holding.
   */
  async *exportNdjson(businessId: string): AsyncGenerator<string> {
    const where = { businessId };
    const line = (table: string, row: unknown) =>
      `${JSON.stringify({ table, row })}\n`;

    yield line('_meta', {
      exportedAt: new Date().toISOString(),
      businessId,
      format: 'ndjson',
      version: 1,
    });

    // Singleton: one row, no paging.
    yield line('business', await this.get(businessId));

    // Users never carry their password hash out of the system.
    yield* this.pageTable('user', (args) =>
      this.prisma.user.findMany({
        ...args,
        where,
        select: {
          id: true, email: true, name: true, role: true,
          storeId: true, isActive: true, emailVerified: true, createdAt: true,
        },
      }),
    );

    yield* this.pageTable('store', (a) => this.prisma.store.findMany({ ...a, where }));
    yield* this.pageTable('category', (a) => this.prisma.category.findMany({ ...a, where }));
    yield* this.pageTable('tax', (a) => this.prisma.tax.findMany({ ...a, where }));
    yield* this.pageTable('product', (a) =>
      this.prisma.product.findMany({
        ...a,
        where,
        include: { categories: { select: { id: true, name: true } } },
      }),
    );
    yield* this.pageTable('supplier', (a) => this.prisma.supplier.findMany({ ...a, where }));
    yield* this.pageTable('customer', (a) => this.prisma.customer.findMany({ ...a, where }));
    yield* this.pageTable('purchase', (a) =>
      this.prisma.purchase.findMany({ ...a, where, include: { items: true } }),
    );
    yield* this.pageTable('sale', (a) =>
      this.prisma.sale.findMany({ ...a, where, include: { items: true } }),
    );
    yield* this.pageTable('stockItem', (a) => this.prisma.stockItem.findMany({ ...a, where }));
    yield* this.pageTable('stockMovement', (a) =>
      this.prisma.stockMovement.findMany({ ...a, where }),
    );
    yield* this.pageTable('batch', (a) => this.prisma.batch.findMany({ ...a, where }));
    // The records a shop's books and warranties rest on. The export stopped
    // at stock, so a "full" download -- the backup an owner keeps, and what a
    // shop leaving the platform is handed -- had no payment history, no till
    // reports and no serial numbers.
    yield* this.pageTable('serial', (a) => this.prisma.serial.findMany({ ...a, where }));
    yield* this.pageTable('shift', (a) => this.prisma.shift.findMany({ ...a, where }));
    yield* this.pageTable('cashMovement', (a) =>
      this.prisma.cashMovement.findMany({ ...a, where }),
    );
    yield* this.pageTable('payment', (a) => this.prisma.payment.findMany({ ...a, where }));
    yield* this.pageTable('auditLog', (a) => this.prisma.auditLog.findMany({ ...a, where }));
    yield* this.pageTable('supportTicket', (a) =>
      this.prisma.supportTicket.findMany({ ...a, where, include: { messages: true } }),
    );
  }

  /**
   * Walk one table in id order, a page at a time, yielding NDJSON lines.
   *
   * Keyset pagination on the primary key, not `skip`/`offset`: offset makes
   * the database count past everything it has already returned, so the last
   * page of a long table costs the most. Ordering by `id` also gives a stable
   * walk while rows are being written underneath it -- cuids ascend, so a row
   * created mid-export lands after the cursor and is simply included.
   */
  private async *pageTable<T extends { id: string }>(
    table: string,
    fetch: (args: {
      take: number;
      orderBy: { id: 'asc' };
      cursor?: { id: string };
      skip?: number;
    }) => Promise<T[]>,
    pageSize = 500,
  ): AsyncGenerator<string> {
    let cursor: string | undefined;
    for (;;) {
      const rows = await fetch({
        take: pageSize,
        orderBy: { id: 'asc' },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows) yield `${JSON.stringify({ table, row })}\n`;
      if (rows.length < pageSize) return;
      cursor = rows[rows.length - 1].id;
    }
  }
}
