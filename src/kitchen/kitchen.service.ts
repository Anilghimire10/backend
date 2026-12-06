import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DiningOrderItemStatus,
  DiningSessionStatus,
  KitchenTicketStatus,
  Prisma,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RecipesService } from '../recipes/recipes.service';
import { AuthUser } from '../common/types/auth-user';
import { assertOwnStore, scopeToStore } from '../common/store-scope';
import { TX_OPTS } from '../common/prisma-tx';
import {
  CreateStationDto,
  QueryStationsDto,
  QueryTicketsDto,
  SetStationProductsDto,
  SetTicketStatusDto,
  UpdateStationDto,
} from './dto/kitchen.dto';

/** Which ticket states may follow a given one (same-state is a no-op). */
const NEXT: Record<KitchenTicketStatus, KitchenTicketStatus[]> = {
  NEW: [KitchenTicketStatus.ACCEPTED, KitchenTicketStatus.VOIDED],
  ACCEPTED: [KitchenTicketStatus.PREPARING, KitchenTicketStatus.VOIDED],
  PREPARING: [KitchenTicketStatus.READY, KitchenTicketStatus.VOIDED],
  READY: [KitchenTicketStatus.SERVED, KitchenTicketStatus.VOIDED],
  SERVED: [],
  VOIDED: [],
};

/** Whether a KDS ticket may move from one state to another. */
export function canTransitionTicket(
  from: KitchenTicketStatus,
  to: KitchenTicketStatus,
) {
  return from === to || NEXT[from].includes(to);
}

const ACTIVE: KitchenTicketStatus[] = [
  KitchenTicketStatus.NEW,
  KitchenTicketStatus.ACCEPTED,
  KitchenTicketStatus.PREPARING,
  KitchenTicketStatus.READY,
];

/** The dining-line state that best reflects a kitchen ticket state. */
const DINING_STATE: Partial<
  Record<KitchenTicketStatus, DiningOrderItemStatus>
> = {
  [KitchenTicketStatus.READY]: DiningOrderItemStatus.READY,
  [KitchenTicketStatus.SERVED]: DiningOrderItemStatus.SERVED,
  [KitchenTicketStatus.VOIDED]: DiningOrderItemStatus.VOIDED,
};

const TICKET_INCLUDE = {
  station: { select: { id: true, name: true, code: true } },
  session: {
    select: {
      id: true,
      code: true,
      type: true,
      guestCount: true,
      openedAt: true,
      table: { select: { id: true, code: true, name: true, room: true } },
    },
  },
  lines: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.KitchenTicketInclude;

type Ticket = Prisma.KitchenTicketGetPayload<{ include: typeof TICKET_INCLUDE }>;

@Injectable()
export class KitchenService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private recipes: RecipesService,
  ) {}

  // ---- Stations -----------------------------------------------------------

  async createStation(user: AuthUser, dto: CreateStationDto) {
    const storeId = dto.storeId ?? user.storeId;
    if (!storeId) throw new BadRequestException('Choose a store for the station');
    assertOwnStore(user, storeId);
    await this.assertStore(user.businessId, storeId);
    if (dto.printerId) {
      await this.assertPrinter(user.businessId, storeId, dto.printerId);
    }
    const { storeId: _ignored, ...rest } = dto;
    void _ignored;
    try {
      return await this.prisma.kitchenStation.create({
        data: { businessId: user.businessId, storeId, ...rest },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('That station name is already used at this branch');
      }
      throw e;
    }
  }

  async listStations(user: AuthUser, q: QueryStationsDto) {
    const storeId = scopeToStore(user, q.storeId);
    return this.prisma.kitchenStation.findMany({
      where: {
        businessId: user.businessId,
        ...(storeId ? { storeId } : {}),
      },
      orderBy: [{ storeId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        routes: {
          include: {
            product: { select: { id: true, name: true, sku: true, isActive: true } },
          },
        },
        // The app prints a station's tickets to this printer, so the setup
        // screen needs the full target, not just an id.
        printer: {
          select: {
            id: true,
            name: true,
            role: true,
            connection: true,
            host: true,
            port: true,
            protocol: true,
            paperWidth: true,
            copies: true,
            autoPrint: true,
            isActive: true,
          },
        },
        _count: {
          select: {
            tickets: { where: { status: { in: ACTIVE } } },
          },
        },
      },
    });
  }

  async updateStation(user: AuthUser, id: string, dto: UpdateStationDto) {
    const station = await this.requireStation(user, id);
    if (dto.printerId) {
      await this.assertPrinter(user.businessId, station.storeId, dto.printerId);
    }
    const { storeId: _ignored, ...rest } = dto;
    void _ignored;
    try {
      return await this.prisma.kitchenStation.update({
        where: { id: station.id },
        data: rest,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('That station name is already used at this branch');
      }
      throw e;
    }
  }

  async removeStation(user: AuthUser, id: string) {
    const station = await this.requireStation(user, id);
    const open = await this.prisma.kitchenTicket.count({
      where: {
        stationId: station.id,
        status: { in: ACTIVE },
      },
    });
    if (open) {
      throw new ConflictException(
        'This station still has tickets on the pass. Clear them before retiring it.',
      );
    }
    // Soft-retire: old tickets keep pointing at a station whose name they can
    // still show, while the KDS stops offering it.
    return this.prisma.kitchenStation.update({
      where: { id: station.id },
      data: { isActive: false },
    });
  }

  /** Replace the products that fire to this station. */
  async setStationProducts(
    user: AuthUser,
    stationId: string,
    dto: SetStationProductsDto,
  ) {
    const station = await this.requireStation(user, stationId);
    const productIds = [...new Set(dto.productIds)];
    if (productIds.length) {
      const found = await this.prisma.product.count({
        where: { id: { in: productIds }, businessId: user.businessId },
      });
      if (found !== productIds.length) {
        throw new BadRequestException('One or more products are invalid');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // Remove the routes this station no longer owns, then upsert the rest.
      // The upsert moves a product off another station at the same branch
      // because (storeId, productId) is unique.
      await tx.kitchenStationProduct.deleteMany({
        where: {
          stationId: station.id,
          ...(productIds.length ? { productId: { notIn: productIds } } : {}),
        },
      });
      for (const productId of productIds) {
        await tx.kitchenStationProduct.upsert({
          where: {
            storeId_productId: { storeId: station.storeId, productId },
          },
          create: {
            businessId: user.businessId,
            storeId: station.storeId,
            stationId: station.id,
            productId,
          },
          update: { stationId: station.id },
        });
      }
    }, TX_OPTS);

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'kitchen.station.products',
      entity: 'KitchenStation',
      entityId: station.id,
      summary: `Station ${station.name}: ${productIds.length} product route(s)`,
    });
    return this.listStations(user, { storeId: station.storeId });
  }

  // ---- Sending a round ----------------------------------------------------

  /**
   * Fire every not-yet-sent line on an open check. Lines are grouped by the
   * station their product routes to at this branch; an unrouted product falls
   * back to the branch's default "Kitchen" station so nothing is ever lost.
   */
  async sendRound(user: AuthUser, sessionId: string) {
    const session = await this.prisma.diningSession.findFirst({
      where: { id: sessionId, businessId: user.businessId },
      include: {
        table: { select: { code: true } },
        items: {
          where: {
            status: DiningOrderItemStatus.ORDERED,
            saleId: null,
          },
        },
      },
    });
    if (!session) throw new NotFoundException('Dining session not found');
    assertOwnStore(user, session.storeId);
    if (session.status !== DiningSessionStatus.OPEN) {
      throw new BadRequestException('This check is no longer open');
    }
    if (session.items.length === 0) {
      throw new BadRequestException('There is nothing new to send to the kitchen');
    }

    const routes = await this.prisma.kitchenStationProduct.findMany({
      where: {
        businessId: user.businessId,
        storeId: session.storeId,
        productId: { in: session.items.map((i) => i.productId) },
        station: { isActive: true },
      },
      include: { station: true },
    });
    const routeMap = new Map(routes.map((r) => [r.productId, r.station]));

    const defaultStation = session.items.some((i) => !routeMap.has(i.productId))
      ? await this.ensureDefaultStation(user.businessId, session.storeId)
      : null;

    const groups = new Map<
      string,
      { stationName: string; stationId: string; items: typeof session.items }
    >();
    for (const item of session.items) {
      const station = routeMap.get(item.productId) ?? defaultStation!;
      const key = station.id;
      const group = groups.get(key);
      if (group) group.items.push(item);
      else {
        groups.set(key, {
          stationId: station.id,
          stationName: station.name,
          items: [item],
        });
      }
    }

    // Low-stock warning, never a block: service may still fire the round.
    const warnings = await this.recipes.warningsForItems(
      user.businessId,
      session.storeId,
      session.items.map((i) => ({
        productId: i.productId,
        quantity: Number(i.quantity),
      })),
    );

    const last = await this.prisma.kitchenTicket.aggregate({
      where: { sessionId: session.id },
      _max: { round: true },
    });
    const round = (last._max.round ?? 0) + 1;

    const tickets = await this.prisma.$transaction(async (tx) => {
      const created: Ticket[] = [];
      for (const group of groups.values()) {
        const ticket = await tx.kitchenTicket.create({
          data: {
            businessId: user.businessId,
            storeId: session.storeId,
            sessionId: session.id,
            stationId: group.stationId,
            code: this.newTicketCode(),
            round,
            note: session.note,
            createdById: user.userId,
            lines: {
              create: group.items.map((item) => ({
                diningOrderItemId: item.id,
                productId: item.productId,
                name: item.name,
                quantity: item.quantity,
                modifiers:
                  item.modifiers === null
                    ? Prisma.JsonNull
                    : (item.modifiers as Prisma.InputJsonValue),
                note: item.note,
                seat: item.seat,
                stationId: group.stationId,
                stationName: group.stationName,
              })),
            },
          },
          include: TICKET_INCLUDE,
        });
        created.push(ticket);
      }
      await tx.diningOrderItem.updateMany({
        where: { id: { in: session.items.map((i) => i.id) } },
        data: { status: DiningOrderItemStatus.SENT },
      });
      return created;
    }, TX_OPTS);

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'kitchen.round.send',
      entity: 'DiningSession',
      entityId: session.id,
      summary: `Sent round ${round} for ${session.code} to ${tickets.length} station(s)`,
    });

    return {
      sessionId: session.id,
      sessionCode: session.code,
      tableCode: session.table?.code ?? null,
      round,
      tickets,
      warnings,
    };
  }

  // ---- KDS ----------------------------------------------------------------

  async listTickets(user: AuthUser, q: QueryTicketsDto) {
    const storeId = scopeToStore(user, q.storeId);
    if (q.stationId) {
      await this.requireStation(user, q.stationId);
    }
    const status = this.parseStatusFilter(q.status);
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        businessId: user.businessId,
        ...(storeId ? { storeId } : {}),
        ...(q.stationId ? { stationId: q.stationId } : {}),
        ...(q.sessionId ? { sessionId: q.sessionId } : {}),
        ...(status ? { status: { in: status } } : {}),
      },
      orderBy: [{ firedAt: 'asc' }, { createdAt: 'asc' }],
      take: 200,
      include: TICKET_INCLUDE,
    });
    // Polling client uses serverTime + updatedAt to avoid flashing old state.
    return { serverTime: new Date().toISOString(), tickets };
  }

  async findTicket(user: AuthUser, id: string) {
    const ticket = await this.prisma.kitchenTicket.findFirst({
      where: { id, businessId: user.businessId },
      include: TICKET_INCLUDE,
    });
    if (!ticket) throw new NotFoundException('Kitchen ticket not found');
    assertOwnStore(user, ticket.storeId);
    return ticket;
  }

  async setTicketStatus(user: AuthUser, id: string, dto: SetTicketStatusDto) {
    const ticket = await this.findTicket(user, id);
    if (ticket.status === dto.status) return ticket;
    if (!canTransitionTicket(ticket.status, dto.status)) {
      throw new BadRequestException(
        `A ticket cannot go from ${ticket.status} to ${dto.status}`,
      );
    }
    if (dto.status === KitchenTicketStatus.VOIDED && !dto.reason?.trim()) {
      throw new BadRequestException('A voided ticket needs a reason');
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.kitchenTicket.update({
        where: { id: ticket.id },
        data: {
          status: dto.status,
          ...(dto.status === KitchenTicketStatus.ACCEPTED
            ? { acceptedAt: now }
            : {}),
          ...(dto.status === KitchenTicketStatus.READY ? { readyAt: now } : {}),
          ...(dto.status === KitchenTicketStatus.SERVED ? { servedAt: now } : {}),
          ...(dto.status === KitchenTicketStatus.VOIDED
            ? { voidedAt: now, note: dto.reason?.trim() }
            : {}),
        },
        include: TICKET_INCLUDE,
      });
      // Lines that are already voided stay voided; the rest follow the ticket.
      await tx.kitchenTicketLine.updateMany({
        where: {
          ticketId: ticket.id,
          status: { not: KitchenTicketStatus.VOIDED },
        },
        data: {
          status: dto.status,
          ...(dto.status === KitchenTicketStatus.VOIDED
            ? { voidReason: dto.reason?.trim() }
            : {}),
        },
      });
      // Mirror the state onto the guest's check so service staff see it too.
      const diningState = DINING_STATE[dto.status];
      const lineIds = ticket.lines
        .map((l) => l.diningOrderItemId)
        .filter((v): v is string => Boolean(v));
      if (diningState && lineIds.length) {
        await tx.diningOrderItem.updateMany({
          where: { id: { in: lineIds } },
          data: {
            status: diningState,
            ...(diningState === DiningOrderItemStatus.VOIDED
              ? { saleId: null }
              : {}),
          },
        });
      }
      return updated;
    }, TX_OPTS);

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: `kitchen.ticket.${dto.status.toLowerCase()}`,
      entity: 'KitchenTicket',
      entityId: ticket.id,
      summary: dto.reason
        ? `Ticket ${ticket.code}: ${ticket.status} → ${dto.status} (${dto.reason})`
        : `Ticket ${ticket.code}: ${ticket.status} → ${dto.status}`,
    });
    return updated;
  }

  /** What service staff see for one check: ticket states + item states. */
  async sessionStatus(user: AuthUser, sessionId: string) {
    const session = await this.prisma.diningSession.findFirst({
      where: { id: sessionId, businessId: user.businessId },
      include: {
        table: { select: { id: true, code: true, name: true, status: true } },
        items: { orderBy: { createdAt: 'asc' as const } },
        kitchenTickets: {
          orderBy: [{ firedAt: 'asc' }],
          include: TICKET_INCLUDE,
        },
      },
    });
    if (!session) throw new NotFoundException('Dining session not found');
    assertOwnStore(user, session.storeId);
    const counts = Object.fromEntries(
      Object.values(KitchenTicketStatus).map((value) => [
        value,
        session.kitchenTickets.filter((t) => t.status === value).length,
      ]),
    );
    return {
      session: {
        id: session.id,
        code: session.code,
        status: session.status,
        storeId: session.storeId,
        table: session.table,
        openedAt: session.openedAt,
        closedAt: session.closedAt,
      },
      items: session.items,
      tickets: session.kitchenTickets,
      counts,
      serverTime: new Date().toISOString(),
    };
  }

  // ---- helpers ------------------------------------------------------------

  private parseStatusFilter(value?: string): KitchenTicketStatus[] | null {
    if (!value || value === 'active') return ACTIVE;
    if (value === 'all') return null;
    if ((Object.values(KitchenTicketStatus) as string[]).includes(value)) {
      return [value as KitchenTicketStatus];
    }
    throw new BadRequestException('Unknown ticket status filter');
  }

  private async requireStation(user: AuthUser, id: string) {
    const station = await this.prisma.kitchenStation.findFirst({
      where: { id, businessId: user.businessId },
    });
    if (!station) throw new NotFoundException('Kitchen station not found');
    assertOwnStore(user, station.storeId);
    return station;
  }

  private async assertStore(businessId: string, storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, businessId },
      select: { id: true },
    });
    if (!store) throw new BadRequestException('Invalid store');
  }

  /** A station may only point at a printer from its own branch. */
  private async assertPrinter(
    businessId: string,
    storeId: string,
    printerId: string,
  ) {
    const printer = await this.prisma.printer.findFirst({
      where: { id: printerId, businessId, storeId, isActive: true },
      select: { id: true },
    });
    if (!printer) {
      throw new BadRequestException(
        'That printer is not an active printer at this branch',
      );
    }
  }

  /** The branch's catch-all station, created on first use. */
  private async ensureDefaultStation(businessId: string, storeId: string) {
    const existing = await this.prisma.kitchenStation.findFirst({
      where: { businessId, storeId, name: 'Kitchen', isActive: true },
    });
    if (existing) return existing;
    return this.prisma.kitchenStation.create({
      data: { businessId, storeId, name: 'Kitchen', code: 'KITCHEN' },
    });
  }

  private newTicketCode() {
    return `K-${randomBytes(4).toString('hex').toUpperCase()}`;
  }
}
