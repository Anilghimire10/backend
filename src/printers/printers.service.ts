import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Printer, PrinterConnection } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/types/auth-user';
import { assertOwnStore, scopeToStore } from '../common/store-scope';
import { TX_OPTS } from '../common/prisma-tx';
import {
  CreatePrinterDto,
  QueryPrintersDto,
  UpdatePrinterDto,
} from './dto/printer.dto';

/**
 * What is wrong with a printer target, or null when it can be saved.
 *
 * Pure and exported so the register's setup screen and the unit checks agree
 * with the service. A network printer needs an address; a Bluetooth/USB
 * printer needs the paired device id. Paper is 58 or 80 mm, copies 1-5.
 */
export function printerConfigProblem(input: {
  connection: PrinterConnection;
  host?: string | null;
  port?: number | null;
  paperWidth?: number | null;
  copies?: number | null;
}): string | null {
  const host = input.host?.trim();
  if (input.connection === PrinterConnection.NETWORK) {
    if (!host) {
      return 'A network printer needs an IP address or host name';
    }
    const port = input.port ?? 9100;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return 'Printer port must be between 1 and 65535';
    }
  } else if (!host) {
    return 'Choose the printer device to pair with';
  }
  if (input.paperWidth != null && ![58, 80].includes(input.paperWidth)) {
    return 'Paper width must be 58 or 80 mm';
  }
  if (
    input.copies != null &&
    (!Number.isInteger(input.copies) || input.copies < 1 || input.copies > 5)
  ) {
    return 'Copies must be between 1 and 5';
  }
  return null;
}

@Injectable()
export class PrintersService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  async create(user: AuthUser, dto: CreatePrinterDto) {
    const storeId = dto.storeId ?? user.storeId;
    if (!storeId) {
      throw new BadRequestException('Choose a store for the printer');
    }
    assertOwnStore(user, storeId);
    await this.assertStore(user.businessId, storeId);

    const connection = dto.connection ?? PrinterConnection.NETWORK;
    this.assertConfig({
      connection,
      host: dto.host,
      port: dto.port,
      paperWidth: dto.paperWidth,
      copies: dto.copies,
    });

    const { storeId: _ignored, ...rest } = dto;
    void _ignored;
    const printer = await this.prisma.printer.create({
      data: {
        businessId: user.businessId,
        storeId,
        ...rest,
        connection,
      },
    });

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'printer.create',
      entity: 'Printer',
      entityId: printer.id,
      summary: `${printer.name} (${printer.role}) at ${printer.host ?? 'no host'}`,
    });
    return printer;
  }

  async list(user: AuthUser, q: QueryPrintersDto) {
    const storeId = scopeToStore(user, q.storeId);
    return this.prisma.printer.findMany({
      where: {
        businessId: user.businessId,
        ...(storeId ? { storeId } : {}),
        ...(q.role ? { role: q.role } : {}),
      },
      orderBy: [{ storeId: 'asc' }, { role: 'asc' }, { name: 'asc' }],
      include: {
        // Which stations fire to this printer, so the setup screen can show
        // "Kitchen, Bar" next to the printer instead of only its role.
        stations: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async update(user: AuthUser, id: string, dto: UpdatePrinterDto) {
    const printer = await this.requirePrinter(user, id);
    const { storeId: _ignored, ...rest } = dto;
    void _ignored;

    const connection = rest.connection ?? printer.connection;
    this.assertConfig({
      connection,
      host: rest.host !== undefined ? rest.host : printer.host,
      port: rest.port !== undefined ? rest.port : printer.port,
      paperWidth: rest.paperWidth ?? printer.paperWidth,
      copies: rest.copies ?? printer.copies,
    });

    const updated = await this.prisma.printer.update({
      where: { id: printer.id },
      data: rest,
    });

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'printer.update',
      entity: 'Printer',
      entityId: printer.id,
      summary: `${updated.name} (${updated.role}) at ${updated.host ?? 'no host'}`,
    });
    return updated;
  }

  /**
   * Retire a printer. Soft delete keeps its history readable, and the station
   * mappings are cleared so a ticket never fires at a retired device.
   */
  async remove(user: AuthUser, id: string) {
    const printer = await this.requirePrinter(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.kitchenStation.updateMany({
        where: { printerId: printer.id },
        data: { printerId: null },
      });
      await tx.printer.update({
        where: { id: printer.id },
        data: { isActive: false },
      });
    }, TX_OPTS);

    void this.audit.record({
      businessId: user.businessId,
      userId: user.userId,
      action: 'printer.retire',
      entity: 'Printer',
      entityId: printer.id,
      summary: `Retired ${printer.name}`,
    });
    return { message: 'Printer retired' };
  }

  private assertConfig(input: {
    connection: PrinterConnection;
    host?: string | null;
    port?: number | null;
    paperWidth?: number | null;
    copies?: number | null;
  }) {
    const problem = printerConfigProblem(input);
    if (problem) throw new BadRequestException(problem);
  }

  private async requirePrinter(user: AuthUser, id: string): Promise<Printer> {
    const printer = await this.prisma.printer.findFirst({
      where: { id, businessId: user.businessId },
    });
    if (!printer) throw new NotFoundException('Printer not found');
    assertOwnStore(user, printer.storeId);
    return printer;
  }

  private async assertStore(businessId: string, storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, businessId },
      select: { id: true },
    });
    if (!store) throw new BadRequestException('Invalid store');
  }
}
