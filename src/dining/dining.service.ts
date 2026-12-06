import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DiningOrderItem,
  DiningOrderItemStatus,
  DiningSession,
  DiningSessionStatus,
  DiningSessionType,
  KitchenTicketStatus,
  PaymentMethod,
  Prisma,
  TableStatus,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SalesService } from '../sales/sales.service';
import { AuditService } from '../audit/audit.service';
import { RecipesService } from '../recipes/recipes.service';
import { AuthUser } from '../common/types/auth-user';
import { assertOwnStore, scopeToStore } from '../common/store-scope';
import { TX_OPTS } from '../common/prisma-tx';
import {
  AddSessionItemsDto,
  CheckoutSessionDto,
  CloseSessionDto,
  CombineSessionDto,
  CreateTableDto,
  MoveSessionDto,
  OpenSessionDto,
  QuerySessionsDto,
  QueryTablesDto,
  SplitGroupDto,
  SplitPreviewDto,
  SplitReportQueryDto,
  UpdateSessionDto,
  UpdateTableDto,
} from './dto/dining.dto';
import { SaleItemDto } from '../sales/dto/create-sale.dto';
import { SETTLE_METHODS } from '../payments/payments.service';
import { currencyMinorUnits } from '../common/format';

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

const SESSION_INCLUDE = {
  table: {
    select: { id: true, code: true, name: true, room: true, seats: true, status: true },
  },
  openedBy: { select: { id: true, name: true } },
  items: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.DiningSessionInclude;

/**
 * Live totals for a check: voided and already-paid items never count. The
 * line total is the source of truth because it already includes tax in the
 * inclusive-pricing case; adding `taxAmount` again would double it.
 */
export function sessionTotals(items: {
  status: DiningOrderItemStatus;
  lineTotal: unknown;
  taxAmount: unknown;
  saleId?: string | null;
}[]) {
  const live = items.filter(
    (i) => i.status !== DiningOrderItemStatus.VOIDED && !i.saleId,
  );
  const total = round2(live.reduce((sum, i) => sum + Number(i.lineTotal), 0));
  const tax = round2(live.reduce((sum, i) => sum + Number(i.taxAmount), 0));
  return {
    subtotal: round2(total - tax),
    tax,
    total,
    itemCount: live.length,
  };
}

/**
 * Split an amount across weights on the currency's minor-unit grid. The last
 * weight absorbs the rounding remainder, so the parts always add back to
 * exactly `amount` — a split bill must never leave a stray cent unallocated.
 */
export function allocateSplit(
  amount: number,
  weights: number[],
  minorUnits = 2,
): number[] {
  const factor = 10 ** Math.max(0, Math.min(3, minorUnits));
  const units = Math.round(amount * factor);
  if (!weights.length || units === 0) return weights.map(() => 0);
  const positive = weights.map((w) => Math.max(w, 0));
  const sum = positive.reduce((s, w) => s + w, 0);
  let remaining = units;
  return positive.map((w, i) => {
    if (i === positive.length - 1) {
      const take = remaining;
      remaining = 0;
      return take / factor;
    }
    const share =
      sum > 0
        ? Math.round((units * w) / sum)
        : Math.floor(units / positive.length);
    const take = Math.min(Math.max(share, 0), remaining);
    remaining -= take;
    return take / factor;
  });
}

/** Equal tender rows that add up to exactly `total` on the currency grid. */
export function equalSplitPayments(
  total: number,
  parts: number,
  method: PaymentMethod,
  minorUnits = 2,
): { method: PaymentMethod; amount: number }[] {
  if (total <= 0) return [];
  const factor = 10 ** Math.max(0, Math.min(3, minorUnits));
  const units = Math.round(total * factor);
  if (units < parts) {
    throw new BadRequestException('The check is too small to split that many ways');
  }
  const base = Math.floor(units / parts);
  let remainder = units - base * parts;
  const rows: { method: PaymentMethod; amount: number }[] = [];
  for (let i = 0; i < parts; i++) {
    const amount = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    rows.push({ method, amount: amount / factor });
  }
  return rows;
}

/** A modifier exactly as it was stored on a dining line. */
interface StoredModifier {
  groupId: string | null;
  groupName: string;
  optionId: string | null;
  optionName: string;
  priceDelta: number;
  quantity: number;
}

interface PlannedItemGroup {
  dto: SplitGroupDto;
  items: DiningOrderItem[];
}

interface PlannedSaleGroup {
  items: DiningOrderItem[];
  saleItems: SaleItemDto[];
  subtotal: number;
  tax: number;
  gross: number;
  discount: number;
  serviceCharge: number;
  packagingFee: number;
  tip: number;
  total: number;
  paymentMethod: PaymentMethod;
  amountPaid?: number;
  payments?: { method: PaymentMethod; amount: number }[];
  customerId?: string;
}

@Injectable()
export class DiningService {
  constructor(
    private prisma: PrismaService,
    private sales: SalesService,
    private audit: AuditService,
    private recipes: RecipesService,
  ) {}

  // ---- Tables -------------------------------------------------------------

  async createTable(user: AuthUser, dto: CreateTableDto) {
    const storeId = dto.storeId ?? user.storeId;
    if (!storeId) throw new BadRequestException('Choose a store for the table');
    assertOwnStore(user, storeId);
    await this.assertStore(user.businessId, storeId);
    const { storeId: _ignored, ...rest } = dto;
    void _ignored;
    try {
      return await this.prisma.restaurantTable.create({
        data: { businessId: user.businessId, storeId, ...rest },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException('That table code is already used at this branch');
      }
      throw e;
    }
  }

  async listTables(user: AuthUser, q: QueryTablesDto) {
    const storeId = scopeToStore(user, q.storeId);
    return this.prisma.restaurantTable.findMany({
      where: {
        businessId: user.businessId,
        ...(storeId ? { storeId } : {}),
      },
      orderBy: [{ storeId: 'asc' }, { sortOrder: 'asc' }, { code: 'asc' }],
      include: {
        sessions: {
          where: { status: DiningSessionStatus.OPEN },
          select: {
            id: true,
            code: true,
            guestCount: true,
            openedAt: true,
            _count: { select: { items: true } },
          },
        },
      },
    });
  }

  async updateTable(user: AuthUser, id: string, dto: UpdateTableDto) {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id, businessId: user.businessId },
    });
    if (!table) throw new NotFoundException('Table not found');
    assertOwnStore(user, table.storeId);
    const { storeId: _ignored, ...rest } = dto;
    void _ignored;
    return this.prisma.restaurantTable.update({ where: { id }, data: rest });
  }

  async removeTable(user: AuthUser, id: string) {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id, businessId: user.businessId },
    });
    if (!table) throw new NotFoundException('Table not found');
    assertOwnStore(user, table.storeId);
    const open = await this.prisma.diningSession.count({
      where: { tableId: id, status: DiningSessionStatus.OPEN },
    });
    if (open) {
      throw new ConflictException(
        'This table has an open check. Close it before retiring the table.',
      );
    }
    return this.prisma.restaurantTable.update({
      where: { id },
      data: { isActive: false, status: TableStatus.OUT_OF_SERVICE },
    });
  }

  /** Return a cleaned table to service. */
  async cleanTable(user: AuthUser, id: string) {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id, businessId: user.businessId },
    });
    if (!table) throw new NotFoundException('Table not found');
    assertOwnStore(user, table.storeId);
    const open = await this.prisma.diningSession.count({
      where: { tableId: id, status: DiningSessionStatus.OPEN },
    });
    if (open) {
      throw new ConflictException('This table still has an open check');
    }
    return this.prisma.restaurantTable.update({
      where: { id },
      data: { status: TableStatus.AVAILABLE },
    });
  }

  // ---- Sessions -----------------------------------------------------------

  async openSession(user: AuthUser, dto: OpenSessionDto) {
    const storeId = dto.storeId ?? user.storeId;
    if (!storeId) throw new BadRequestException('Choose a store');
    assertOwnStore(user, storeId);
    await this.assertStore(user.businessId, storeId);

    const type = dto.type ?? DiningSessionType.DINE_IN;
    if (type === DiningSessionType.DINE_IN && !dto.tableId) {
      throw new BadRequestException('A dine-in check needs a table');
    }

    let tableId: string | null = null;
    if (dto.tableId) {
      const table = await this.prisma.restaurantTable.findFirst({
        where: { id: dto.tableId, businessId: user.businessId, storeId },
      });
      if (!table) throw new BadRequestException('Invalid table');
      if (!table.isActive) throw new BadRequestException('That table is out of service');
      tableId = table.id;
    }

    return this.prisma.$transaction(async (tx) => {
      if (tableId) {
        // Serialise opens on one table: two servers tapping the same free
        // table must not both get a check.
        await tx.$queryRaw`SELECT id FROM "RestaurantTable" WHERE id = ${tableId} FOR UPDATE`;
        const open = await tx.diningSession.findFirst({
          where: { tableId, status: DiningSessionStatus.OPEN },
          select: { id: true, code: true },
        });
        if (open) {
          throw new ConflictException(
            `That table already has an open check (${open.code})`,
          );
        }
      }
      const session = await tx.diningSession.create({
        data: {
          businessId: user.businessId,
          storeId,
          tableId,
          code: this.newSessionCode(type),
          type,
          guestCount: dto.guestCount,
          note: dto.note,
          openedById: user.userId,
        },
        include: SESSION_INCLUDE,
      });
      if (tableId) {
        await tx.restaurantTable.update({
          where: { id: tableId },
          data: { status: TableStatus.OCCUPIED },
        });
      }
      return { ...session, totals: sessionTotals(session.items) };
    }, TX_OPTS);
  }

  async listSessions(user: AuthUser, q: QuerySessionsDto) {
    const storeId = scopeToStore(user, q.storeId);
    const rows = await this.prisma.diningSession.findMany({
      where: {
        businessId: user.businessId,
        ...(storeId ? { storeId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.tableId ? { tableId: q.tableId } : {}),
      },
      orderBy: { openedAt: 'desc' },
      include: SESSION_INCLUDE,
    });
    return rows.map((s) => ({ ...s, totals: sessionTotals(s.items) }));
  }

  async findSession(user: AuthUser, id: string) {
    const session = await this.prisma.diningSession.findFirst({
      where: { id, businessId: user.businessId },
      include: {
        ...SESSION_INCLUDE,
        // A check can be settled by several item-split sales. The detail view
        // shows them so a receipt can be reopened per payer.
        sales: {
          select: {
            id: true,
            receiptNo: true,
            total: true,
            amountPaid: true,
            paymentMethod: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!session) throw new NotFoundException('Dining session not found');
    assertOwnStore(user, session.storeId);
    const totals = sessionTotals(session.items);
    const paidTotal = round2(
      session.sales.reduce((sum, sale) => sum + Number(sale.total), 0),
    );
    return {
      ...session,
      totals,
      paidTotal,
      checkTotal: round2(totals.total + paidTotal),
    };
  }

  /**
   * Low-stock warnings for everything still unpaid on this check. This is a
   * warning, not a gate: checkout itself decides whether to allow negative
   * stock, but the cashier sees what will run out first.
   */
  async stockCheck(user: AuthUser, id: string) {
    const session = await this.prisma.diningSession.findFirst({
      where: { id, businessId: user.businessId },
      include: {
        items: {
          where: {
            status: { not: DiningOrderItemStatus.VOIDED },
            saleId: null,
          },
        },
      },
    });
    if (!session) throw new NotFoundException('Dining session not found');
    assertOwnStore(user, session.storeId);
    const warnings = await this.recipes.warningsForItems(
      user.businessId,
      session.storeId,
      session.items.map((i) => ({
        productId: i.productId,
        quantity: Number(i.quantity),
      })),
    );
    return {
      sessionId: session.id,
      code: session.code,
      storeId: session.storeId,
      ok: warnings.length === 0,
      warnings,
    };
  }

  async updateSession(user: AuthUser, id: string, dto: UpdateSessionDto) {
    const session = await this.requireOpenSession(user, id);
    return this.prisma.diningSession.update({
      where: { id: session.id },
      data: dto,
      include: SESSION_INCLUDE,
    });
  }

  // ---- Checkout and split bills ------------------------------------------

  /**
   * Settle an open check through the real Sales/Payments pipeline. The whole
   * write -- every split sale, its payment rows, recipe stock movements and
   * the session close -- happens in one transaction, so a crash can never
   * leave paid food against an open table or stock deducted twice.
   *
   * FULL and EQUAL settle the whole check on one sale (EQUAL records several
   * tender rows). ITEM creates one sale per payer group; in this version the
   * groups must cover every unpaid line, because a partially paid check would
   * need allocation bookkeeping the register does not yet show.
   */
  async checkout(user: AuthUser, id: string, dto: CheckoutSessionDto) {
    const session = await this.requireOpenSession(user, id);
    assertOwnStore(user, session.storeId);
    const mode = dto.mode ?? 'FULL';

    const result = await this.sales.runWithReceiptRetry(() =>
      this.prisma.$transaction(async (tx) => {
        // Two cashiers tapping "pay" on the same table must not both create a
        // sale for the same food.
        await tx.$queryRaw`SELECT id FROM "DiningSession" WHERE id = ${session.id} FOR UPDATE`;
        const fresh = await tx.diningSession.findFirst({
          where: { id: session.id, businessId: user.businessId },
        });
        if (!fresh || fresh.status !== DiningSessionStatus.OPEN) {
          throw new BadRequestException('This check is no longer open');
        }
        const items = await tx.diningOrderItem.findMany({
          where: {
            sessionId: session.id,
            businessId: user.businessId,
            status: { not: DiningOrderItemStatus.VOIDED },
            saleId: null,
          },
          orderBy: { createdAt: 'asc' },
        });
        if (!items.length) {
          throw new BadRequestException('Nothing left to pay on this check');
        }

        const sales =
          mode === 'ITEM'
            ? await this.createItemSplitSales(tx, user, fresh, items, dto)
            : [
                await this.createWholeCheckSale(
                  tx,
                  user,
                  fresh,
                  items,
                  dto,
                  mode,
                ),
              ];

        const remaining = await tx.diningOrderItem.count({
          where: {
            sessionId: session.id,
            status: { not: DiningOrderItemStatus.VOIDED },
            saleId: null,
          },
        });
        if (remaining) {
          throw new BadRequestException(
            'Some lines on this check are still unpaid',
          );
        }
        await this.closeAfterPayment(tx, user, fresh);
        return { sessionId: fresh.id, code: fresh.code, mode, sales };
      }, TX_OPTS),
    );

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'dining.session.checkout',
      entity: 'DiningSession',
      entityId: session.id,
      summary:
        `Checked out ${session.code} (${mode}) as ${result.sales.length} sale(s): ` +
        result.sales.map((s) => s.receiptNo).join(', '),
    });
    return result;
  }

  /** What a split would charge, before anything is written. */
  async splitPreview(user: AuthUser, id: string, dto: SplitPreviewDto) {
    const session = await this.requireOpenSession(user, id);
    assertOwnStore(user, session.storeId);
    const items = await this.prisma.diningOrderItem.findMany({
      where: {
        sessionId: session.id,
        businessId: user.businessId,
        status: { not: DiningOrderItemStatus.VOIDED },
        saleId: null,
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!items.length) {
      throw new BadRequestException('Nothing left to pay on this check');
    }
    const mode = dto.mode ?? 'FULL';
    const charges = this.chargesFrom(dto);

    if (mode === 'ITEM') {
      const planned = this.planItemGroups(items, dto.groups);
      const groups: PlannedSaleGroup[] = [];
      for (const group of planned) {
        const saleItems = group.items.map((i) => this.orderItemToSaleItem(i));
        const priced = await this.sales.priceMenuLines(
          user,
          session.storeId,
          saleItems,
          0,
        );
        groups.push({
          items: group.items,
          saleItems,
          subtotal: priced.subtotal,
          tax: priced.tax,
          gross: priced.total,
          discount: 0,
          serviceCharge: 0,
          packagingFee: 0,
          tip: 0,
          total: priced.total,
          paymentMethod: group.dto.paymentMethod ?? PaymentMethod.CASH,
          amountPaid: group.dto.amountPaid,
          payments: group.dto.payments,
          customerId: group.dto.customerId,
        });
      }
      const currency = await this.sessionCurrency(
        session.storeId,
        user.businessId,
      );
      this.allocateCharges(groups, charges, currencyMinorUnits(currency));
      return {
        sessionId: session.id,
        code: session.code,
        mode,
        currency,
        groups: groups.map((g) => ({
          items: g.items.map((i) => ({
            orderItemId: i.id,
            name: i.name,
            quantity: Number(i.quantity),
            lineTotal: Number(i.lineTotal),
          })),
          subtotal: g.subtotal,
          tax: g.tax,
          discount: g.discount,
          serviceCharge: g.serviceCharge,
          packagingFee: g.packagingFee,
          tip: g.tip,
          total: g.total,
          paymentMethod: g.paymentMethod,
        })),
        totals: this.sumGroupTotals(groups),
      };
    }

    const saleItems = items.map((i) => this.orderItemToSaleItem(i));
    const priced = await this.sales.priceMenuLines(
      user,
      session.storeId,
      saleItems,
      charges.discount,
    );
    const total = round2(
      priced.total + charges.serviceCharge + charges.packagingFee + charges.tip,
    );
    const result: Record<string, unknown> = {
      sessionId: session.id,
      code: session.code,
      mode,
      currency: priced.currency,
      totals: {
        subtotal: priced.subtotal,
        tax: priced.tax,
        discount: priced.billDiscount,
        serviceCharge: charges.serviceCharge,
        packagingFee: charges.packagingFee,
        tip: charges.tip,
        total,
      },
    };
    if (mode === 'EQUAL') {
      const parts = dto.parts ?? 2;
      result.parts = parts;
      result.payments = equalSplitPayments(
        total,
        parts,
        PaymentMethod.CASH,
        currencyMinorUnits(priced.currency),
      ).map((p) => p.amount);
    }
    return result;
  }

  /** Split-check reporting: how dining checks were paid, per payer group. */
  async splitReport(user: AuthUser, q: SplitReportQueryDto) {
    const storeId = scopeToStore(user, q.storeId);
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    const where: Prisma.SaleWhereInput = {
      businessId: user.businessId,
      diningSessionId: { not: null },
      ...(storeId ? { storeId } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    };
    const sales = await this.prisma.sale.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        receiptNo: true,
        total: true,
        amountPaid: true,
        paymentMethod: true,
        createdAt: true,
        diningSessionId: true,
        diningSession: {
          select: {
            id: true,
            code: true,
            type: true,
            status: true,
            table: { select: { code: true } },
          },
        },
        _count: { select: { items: true } },
      },
    });

    const bySession = new Map<
      string,
      {
        sessionId: string;
        code: string;
        type: DiningSessionType;
        status: DiningSessionStatus;
        tableCode: string | null;
        total: number;
        methods: Set<PaymentMethod>;
        sales: {
          id: string;
          receiptNo: string;
          total: number;
          amountPaid: number;
          paymentMethod: PaymentMethod;
          itemCount: number;
          createdAt: Date;
        }[];
      }
    >();
    for (const sale of sales) {
      if (!sale.diningSessionId || !sale.diningSession) continue;
      const key = sale.diningSessionId;
      let row = bySession.get(key);
      if (!row) {
        row = {
          sessionId: key,
          code: sale.diningSession.code,
          type: sale.diningSession.type,
          status: sale.diningSession.status,
          tableCode: sale.diningSession.table?.code ?? null,
          total: 0,
          methods: new Set(),
          sales: [],
        };
        bySession.set(key, row);
      }
      row.total += Number(sale.total);
      row.methods.add(sale.paymentMethod);
      row.sales.push({
        id: sale.id,
        receiptNo: sale.receiptNo,
        total: Number(sale.total),
        amountPaid: Number(sale.amountPaid),
        paymentMethod: sale.paymentMethod,
        itemCount: sale._count.items,
        createdAt: sale.createdAt,
      });
    }

    const sessions = [...bySession.values()].map((row) => ({
      ...row,
      total: round2(row.total),
      methods: [...row.methods],
      saleCount: row.sales.length,
      isSplit: row.sales.length > 1,
    }));
    const splitSessions = sessions.filter((s) => s.isSplit);
    return {
      from: q.from ?? null,
      to: q.to ?? null,
      storeId: storeId ?? null,
      summary: {
        sessions: sessions.length,
        sales: sales.length,
        splitSessions: splitSessions.length,
        total: round2(sessions.reduce((sum, s) => sum + s.total, 0)),
        splitTotal: round2(
          splitSessions.reduce((sum, s) => sum + s.total, 0),
        ),
      },
      sessions,
    };
  }

  private async createWholeCheckSale(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    session: DiningSession,
    items: DiningOrderItem[],
    dto: CheckoutSessionDto,
    mode: 'FULL' | 'EQUAL',
  ) {
    const saleItems = items.map((i) => this.orderItemToSaleItem(i));
    const charges = this.chargesFrom(dto);
    const paymentMethod = dto.paymentMethod ?? PaymentMethod.CASH;
    let payments: { method: PaymentMethod; amount: number }[] | undefined =
      dto.payments?.map((p) => ({ method: p.method, amount: p.amount }));

    if (!payments?.length && mode === 'EQUAL') {
      const priced = await this.sales.priceMenuLines(
        user,
        session.storeId,
        saleItems,
        charges.discount,
      );
      const total = round2(
        priced.total +
          charges.serviceCharge +
          charges.packagingFee +
          charges.tip,
      );
      if (paymentMethod !== PaymentMethod.CREDIT) {
        const tender = SETTLE_METHODS.includes(paymentMethod)
          ? paymentMethod
          : PaymentMethod.CASH;
        payments = equalSplitPayments(
          total,
          dto.parts ?? 2,
          tender,
          currencyMinorUnits(priced.currency),
        );
      }
    }

    const sale = await this.sales.createInTransaction(tx, user, {
      storeId: session.storeId,
      diningSessionId: session.id,
      customerId: dto.customerId,
      shiftId: dto.shiftId,
      items: saleItems,
      ...charges,
      paymentMethod,
      ...(payments?.length ? { payments } : { amountPaid: dto.amountPaid }),
      note: dto.note,
    });
    await this.markItemsPaid(
      tx,
      sale.id,
      items.map((i) => i.id),
    );
    return sale;
  }

  private async createItemSplitSales(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    session: DiningSession,
    items: DiningOrderItem[],
    dto: CheckoutSessionDto,
  ) {
    const planned = this.planItemGroups(items, dto.groups);
    const charges = this.chargesFrom(dto);

    // Price every payer group before writing anything. The group gross totals
    // are also the weights for sharing bill-level discount and charges.
    const groups: PlannedSaleGroup[] = [];
    for (const group of planned) {
      const saleItems = group.items.map((i) => this.orderItemToSaleItem(i));
      const priced = await this.sales.priceMenuLines(
        user,
        session.storeId,
        saleItems,
        0,
      );
      groups.push({
        items: group.items,
        saleItems,
        subtotal: priced.subtotal,
        tax: priced.tax,
        gross: priced.total,
        discount: 0,
        serviceCharge: 0,
        packagingFee: 0,
        tip: 0,
        total: priced.total,
        paymentMethod:
          group.dto.paymentMethod ?? dto.paymentMethod ?? PaymentMethod.CASH,
        amountPaid: group.dto.amountPaid,
        payments: group.dto.payments,
        customerId: group.dto.customerId ?? dto.customerId,
      });
    }
    // Validate the bill-level discount against the whole check, not just one
    // group, so an over-discount fails before any sale is written.
    const full = await this.sales.priceMenuLines(
      user,
      session.storeId,
      items.map((i) => this.orderItemToSaleItem(i)),
      charges.discount,
    );
    this.allocateCharges(groups, charges, currencyMinorUnits(full.currency));
    const expected = round2(
      full.total +
        charges.serviceCharge +
        charges.packagingFee +
        charges.tip,
    );

    const sales: Prisma.SaleGetPayload<{
      include: { items: { include: { modifiers: true } } };
    }>[] = [];
    for (const group of groups) {
      const sale = await this.sales.createInTransaction(tx, user, {
        storeId: session.storeId,
        diningSessionId: session.id,
        customerId: group.customerId,
        shiftId: dto.shiftId,
        items: group.saleItems,
        discount: group.discount,
        serviceCharge: group.serviceCharge,
        packagingFee: group.packagingFee,
        tip: group.tip,
        paymentMethod: group.paymentMethod,
        amountPaid: group.amountPaid,
        payments: group.payments,
        note: dto.note,
      });
      await this.markItemsPaid(
        tx,
        sale.id,
        group.items.map((i) => i.id),
      );
      sales.push(sale);
    }

    const actual = round2(
      sales.reduce((sum, sale) => sum + Number(sale.total), 0),
    );
    if (Math.abs(actual - expected) > 0.009) {
      throw new BadRequestException(
        'Split allocation does not add up to the check total',
      );
    }
    return sales;
  }

  /** Validate an item split and return the lines each payer is settling. */
  private planItemGroups(
    items: DiningOrderItem[],
    groups: SplitGroupDto[] | undefined,
  ): PlannedItemGroup[] {
    if (!groups?.length) {
      throw new BadRequestException('An item split needs at least one payer group');
    }
    const byId = new Map(items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    const planned = groups.map((group) => {
      if (!group.items?.length) {
        throw new BadRequestException('Each payer group needs at least one item');
      }
      const chosen: DiningOrderItem[] = [];
      for (const split of group.items) {
        const item = byId.get(split.orderItemId);
        if (!item) {
          throw new BadRequestException(
            'One or more split items are not unpaid lines on this check',
          );
        }
        if (seen.has(item.id)) {
          throw new BadRequestException('A line can only be paid once');
        }
        const quantity = split.quantity ?? Number(item.quantity);
        if (Math.abs(quantity - Number(item.quantity)) > 0.0005) {
          throw new BadRequestException(
            'This version pays whole lines only; partial item splits are not supported',
          );
        }
        seen.add(item.id);
        chosen.push(item);
      }
      return { dto: group, items: chosen };
    });
    if (seen.size !== items.length) {
      throw new BadRequestException(
        'An item split must cover every unpaid line on this check',
      );
    }
    return planned;
  }

  /** Share discount and charges across groups so the parts sum exactly. */
  private allocateCharges(
    groups: PlannedSaleGroup[],
    charges: {
      discount: number;
      serviceCharge: number;
      packagingFee: number;
      tip: number;
    },
    minorUnits = 2,
  ) {
    const weights = groups.map((g) => g.gross);
    const discounts = allocateSplit(charges.discount, weights, minorUnits);
    const services = allocateSplit(charges.serviceCharge, weights, minorUnits);
    const packaging = allocateSplit(
      charges.packagingFee,
      weights,
      minorUnits,
    );
    const tips = allocateSplit(charges.tip, weights, minorUnits);
    groups.forEach((group, i) => {
      group.discount = discounts[i];
      group.serviceCharge = services[i];
      group.packagingFee = packaging[i];
      group.tip = tips[i];
      group.total = round2(
        group.gross -
          group.discount +
          group.serviceCharge +
          group.packagingFee +
          group.tip,
      );
    });
  }

  private sumGroupTotals(groups: PlannedSaleGroup[]) {
    return {
      subtotal: round2(groups.reduce((sum, g) => sum + g.subtotal, 0)),
      tax: round2(groups.reduce((sum, g) => sum + g.tax, 0)),
      discount: round2(groups.reduce((sum, g) => sum + g.discount, 0)),
      serviceCharge: round2(
        groups.reduce((sum, g) => sum + g.serviceCharge, 0),
      ),
      packagingFee: round2(
        groups.reduce((sum, g) => sum + g.packagingFee, 0),
      ),
      tip: round2(groups.reduce((sum, g) => sum + g.tip, 0)),
      total: round2(groups.reduce((sum, g) => sum + g.total, 0)),
    };
  }

  private chargesFrom(dto: {
    discount?: number;
    serviceCharge?: number;
    packagingFee?: number;
    tip?: number;
  }) {
    return {
      discount: round2(dto.discount ?? 0),
      serviceCharge: round2(dto.serviceCharge ?? 0),
      packagingFee: round2(dto.packagingFee ?? 0),
      tip: round2(dto.tip ?? 0),
    };
  }

  /**
   * A dining line stores the price *with* its modifier deltas. Checkout must
   * hand Sales the base price plus the snapshotted modifiers, or the modifiers
   * would be charged twice.
   */
  private orderItemToSaleItem(item: DiningOrderItem): SaleItemDto {
    const modifiers = this.storedModifiers(item);
    const modifierTotal = round2(
      modifiers.reduce((sum, m) => sum + m.priceDelta * m.quantity, 0),
    );
    const unitPrice = Math.max(0, round2(Number(item.unitPrice) - modifierTotal));
    return {
      productId: item.productId,
      quantity: Number(item.quantity),
      unitPrice,
      ...(modifiers.length
        ? {
            snapshotModifiers: modifiers.map((m) => ({
              groupId: m.groupId ?? undefined,
              groupName: m.groupName,
              optionId: m.optionId ?? undefined,
              optionName: m.optionName,
              priceDelta: m.priceDelta,
              quantity: m.quantity,
            })),
          }
        : {}),
      snapshotTaxRate: Number(item.taxRate),
      ...(item.note ? { note: item.note } : {}),
      ...(item.seat ? { seat: item.seat } : {}),
    };
  }

  private storedModifiers(item: DiningOrderItem): StoredModifier[] {
    if (!Array.isArray(item.modifiers)) return [];
    const out: StoredModifier[] = [];
    for (const raw of item.modifiers) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const value = raw as Record<string, unknown>;
      const groupName =
        typeof value.groupName === 'string' ? value.groupName : '';
      const optionName =
        typeof value.optionName === 'string' ? value.optionName : '';
      if (!groupName || !optionName) continue;
      const priceDelta = Number(value.priceDelta ?? 0);
      const quantity = Number(value.quantity ?? 1);
      out.push({
        groupId: typeof value.groupId === 'string' ? value.groupId : null,
        groupName,
        optionId: typeof value.optionId === 'string' ? value.optionId : null,
        optionName,
        priceDelta: Number.isFinite(priceDelta) ? priceDelta : 0,
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      });
    }
    return out;
  }

  private async markItemsPaid(
    tx: Prisma.TransactionClient,
    saleId: string,
    ids: string[],
  ) {
    if (!ids.length) return;
    await tx.diningOrderItem.updateMany({
      where: { id: { in: ids } },
      data: { saleId, paidAt: new Date() },
    });
  }

  private async closeAfterPayment(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    session: DiningSession,
  ) {
    await tx.diningSession.update({
      where: { id: session.id },
      data: {
        status: DiningSessionStatus.CLOSED,
        closedAt: new Date(),
        closedById: user.userId,
      },
    });
    if (session.tableId) {
      await tx.restaurantTable.update({
        where: { id: session.tableId },
        data: { status: TableStatus.CLEANING },
      });
    }
  }

  private async sessionCurrency(storeId: string, businessId: string) {
    const [store, business] = await Promise.all([
      this.prisma.store.findFirst({
        where: { id: storeId, businessId },
        select: { currency: true },
      }),
      this.prisma.business.findUnique({
        where: { id: businessId },
        select: { currency: true },
      }),
    ]);
    return store?.currency ?? business?.currency ?? null;
  }

  async addItems(user: AuthUser, id: string, dto: AddSessionItemsDto) {
    const session = await this.requireOpenSession(user, id);
    assertOwnStore(user, session.storeId);
    if (dto.items.some((i) => (i.discount ?? 0) > 0)) {
      throw new BadRequestException(
        'Apply discounts to the whole check, not to individual dining lines',
      );
    }
    // Price through the same code as checkout: modifiers, tax, and discounts
    // land on the check exactly as they will on the sale.
    const priced = await this.sales.priceMenuLines(
      user,
      session.storeId,
      dto.items,
    );

    await this.prisma.diningOrderItem.createMany({
      data: priced.lines.map((l) => ({
        businessId: user.businessId,
        sessionId: session.id,
        productId: l.productId,
        name: l.name,
        quantity: round3(l.quantity),
        unitPrice: round2(l.unitPrice + l.modifierUnit),
        lineTotal: l.lineTotal,
        taxRate: l.taxRate,
        taxAmount: l.lineTax,
        modifiers: l.modifiers.length
          ? (l.modifiers as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        note: l.note,
        seat: l.seat,
        status: DiningOrderItemStatus.ORDERED,
        createdById: user.userId,
      })),
    });
    return this.findSession(user, session.id);
  }

  async voidItem(user: AuthUser, sessionId: string, itemId: string, reason: string) {
    const session = await this.requireOpenSession(user, sessionId);
    assertOwnStore(user, session.storeId);
    const item = await this.prisma.diningOrderItem.findFirst({
      where: { id: itemId, sessionId: session.id, businessId: user.businessId },
    });
    if (!item) throw new NotFoundException('Order item not found');
    if (item.status === DiningOrderItemStatus.VOIDED) return item;
    if (item.saleId) {
      throw new BadRequestException(
        'This item has already been paid for. Use a sale return instead of voiding it.',
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.diningOrderItem.update({
        where: { id: item.id },
        data: { status: DiningOrderItemStatus.VOIDED },
      });
      // If the line was already fired, the kitchen needs the cancellation on
      // its ticket too -- a ticket that keeps cooking a voided dish wastes it.
      const firedLines = await tx.kitchenTicketLine.findMany({
        where: { diningOrderItemId: item.id },
        select: { ticketId: true },
      });
      await tx.kitchenTicketLine.updateMany({
        where: {
          diningOrderItemId: item.id,
          status: { not: KitchenTicketStatus.VOIDED },
        },
        data: {
          status: KitchenTicketStatus.VOIDED,
          voidReason: reason,
        },
      });
      for (const ticketId of new Set(firedLines.map((l) => l.ticketId))) {
        const live = await tx.kitchenTicketLine.count({
          where: {
            ticketId,
            status: { not: KitchenTicketStatus.VOIDED },
          },
        });
        if (live === 0) {
          await tx.kitchenTicket.update({
            where: { id: ticketId },
            data: {
              status: KitchenTicketStatus.VOIDED,
              voidedAt: new Date(),
              note: `All items cancelled: ${reason}`,
            },
          });
        }
      }
      return updated;
    }, TX_OPTS);
    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'dining.item.void',
      entity: 'DiningOrderItem',
      entityId: item.id,
      summary: `Voided "${item.name}" x${Number(item.quantity)}: ${reason}`,
    });
    return updated;
  }

  /** Move a check to another free table. Management only; reason kept. */
  async moveSession(user: AuthUser, id: string, dto: MoveSessionDto) {
    const session = await this.requireOpenSession(user, id);
    assertOwnStore(user, session.storeId);
    if (session.tableId === dto.tableId) {
      throw new BadRequestException('The check is already on that table');
    }
    const target = await this.prisma.restaurantTable.findFirst({
      where: { id: dto.tableId, businessId: user.businessId, storeId: session.storeId },
    });
    if (!target) throw new BadRequestException('Invalid table');
    if (!target.isActive) throw new BadRequestException('That table is out of service');

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "RestaurantTable" WHERE id = ${target.id} FOR UPDATE`;
      const taken = await tx.diningSession.findFirst({
        where: { tableId: target.id, status: DiningSessionStatus.OPEN },
        select: { code: true },
      });
      if (taken) {
        throw new ConflictException(`That table already has a check (${taken.code})`);
      }
      const moved = await tx.diningSession.update({
        where: { id: session.id },
        data: { tableId: target.id },
        include: SESSION_INCLUDE,
      });
      await tx.restaurantTable.update({
        where: { id: target.id },
        data: { status: TableStatus.OCCUPIED },
      });
      if (session.tableId) {
        await tx.restaurantTable.update({
          where: { id: session.tableId },
          data: { status: TableStatus.AVAILABLE },
        });
      }
      return { ...moved, totals: sessionTotals(moved.items) };
    }, TX_OPTS).then((result) => {
      void this.audit.record({
        businessId: user.businessId,
        userId: user.userId,
        action: 'dining.session.move',
        entity: 'DiningSession',
        entityId: session.id,
        summary: `Moved check ${session.code} to table ${target.code}: ${dto.reason}`,
      });
      return result;
    });
  }

  /** Combine one open check into another; the source is kept for audit. */
  async combineSessions(user: AuthUser, targetId: string, dto: CombineSessionDto) {
    const target = await this.requireOpenSession(user, targetId);
    const source = await this.requireOpenSession(user, dto.sourceSessionId);
    assertOwnStore(user, target.storeId);
    if (source.storeId !== target.storeId) {
      throw new BadRequestException('Both checks must be at the same branch');
    }
    if (source.id === target.id) {
      throw new BadRequestException('A check cannot be combined with itself');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.diningOrderItem.updateMany({
        where: { sessionId: source.id },
        data: { sessionId: target.id },
      });
      await tx.diningSession.update({
        where: { id: source.id },
        data: {
          status: DiningSessionStatus.CLOSED,
          mergedIntoId: target.id,
          closedAt: new Date(),
          closedById: user.userId,
        },
      });
      if (source.tableId) {
        await tx.restaurantTable.update({
          where: { id: source.tableId },
          data: { status: TableStatus.AVAILABLE },
        });
      }
      return tx.diningSession.findUniqueOrThrow({
        where: { id: target.id },
        include: SESSION_INCLUDE,
      });
    }, TX_OPTS);

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'dining.session.combine',
      entity: 'DiningSession',
      entityId: target.id,
      summary: `Combined ${source.code} into ${target.code}: ${dto.reason}`,
    });
    return { ...result, totals: sessionTotals(result.items) };
  }

  /** Close a check without taking payment (void/comp/walk-out). */
  async closeSession(user: AuthUser, id: string, dto: CloseSessionDto) {
    const session = await this.requireOpenSession(user, id);
    assertOwnStore(user, session.storeId);
    return this.prisma.$transaction(async (tx) => {
      const closed = await tx.diningSession.update({
        where: { id: session.id },
        data: {
          status: DiningSessionStatus.CLOSED,
          closedAt: new Date(),
          closedById: user.userId,
        },
        include: SESSION_INCLUDE,
      });
      if (session.tableId) {
        await tx.restaurantTable.update({
          where: { id: session.tableId },
          data: { status: TableStatus.CLEANING },
        });
      }
      return { ...closed, totals: sessionTotals(closed.items) };
    }, TX_OPTS).then((result) => {
      void this.audit.record({
        businessId: user.businessId,
        userId: user.userId,
        action: 'dining.session.close',
        entity: 'DiningSession',
        entityId: session.id,
        summary: dto.reason
          ? `Closed check ${session.code}: ${dto.reason}`
          : `Closed check ${session.code}`,
      });
      return result;
    });
  }

  // ---- helpers ------------------------------------------------------------

  private newSessionCode(type: DiningSessionType) {
    const prefix = type === DiningSessionType.TAKEAWAY ? 'TA' : 'D';
    return `${prefix}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private async requireOpenSession(user: AuthUser, id: string) {
    const session = await this.prisma.diningSession.findFirst({
      where: { id, businessId: user.businessId },
    });
    if (!session) throw new NotFoundException('Dining session not found');
    if (session.status !== DiningSessionStatus.OPEN) {
      throw new BadRequestException('This check is no longer open');
    }
    return session;
  }

  private async assertStore(businessId: string, storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, businessId },
      select: { id: true },
    });
    if (!store) throw new BadRequestException('Invalid store');
  }
}
