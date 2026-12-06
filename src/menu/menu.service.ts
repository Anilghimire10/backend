import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateModifierGroupDto,
  CreateModifierOptionDto,
  QueryMenuDto,
  SetAvailabilityDto,
  SetTranslationsDto,
  UpdateModifierGroupDto,
  UpdateModifierOptionDto,
} from './dto/menu.dto';
import { paginate } from '../common/dto/pagination.dto';

/** Minutes since midnight for an "HH:MM" string. */
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Day-of-week (0 = Sunday) and minute-of-day in an IANA zone. */
export function zonedClock(timezone: string, at = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const days: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    day: days[get('weekday')] ?? 0,
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/**
 * Whether a serving window is open now. A window that wraps past midnight
 * ("22:00" to "02:00") is open on either side of it; an empty day list means
 * every day. Both ends null means all day.
 */
export function isWithinSchedule(
  row: {
    availableFrom: string | null;
    availableTo: string | null;
    daysOfWeek: number[];
  },
  timezone: string,
  at = new Date(),
) {
  const clock = zonedClock(timezone, at);
  if (row.daysOfWeek.length && !row.daysOfWeek.includes(clock.day)) return false;
  const from = row.availableFrom ? minutes(row.availableFrom) : null;
  const to = row.availableTo ? minutes(row.availableTo) : null;
  if (from === null && to === null) return true;
  if (from !== null && to === null) return clock.minute >= from;
  if (from === null && to !== null) return clock.minute < to;
  return from! <= to!
    ? clock.minute >= from! && clock.minute < to!
    : clock.minute >= from! || clock.minute < to!;
}

const MENU_GROUPS = {
  where: { isActive: true },
  orderBy: { sortOrder: 'asc' as const },
  include: {
    options: {
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' as const },
    },
  },
} satisfies Prisma.ModifierGroupFindManyArgs;

@Injectable()
export class MenuService {
  constructor(private prisma: PrismaService) {}

  /** The sellable menu at one store (or the whole catalog). */
  async list(businessId: string, q: QueryMenuDto) {
    const locale = q.locale ?? 'en';
    const where: Prisma.ProductWhereInput = {
      businessId,
      isActive: true,
      ...(q.categoryId ? { categories: { some: { id: q.categoryId } } } : {}),
      ...(q.storeId
        ? {
            OR: [
              { stockItems: { some: { storeId: q.storeId } } },
              { menuAvailability: { some: { storeId: q.storeId } } },
            ],
          }
        : {}),
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { sku: { contains: q.search, mode: 'insensitive' } },
              { barcode: { contains: q.search, mode: 'insensitive' } },
              {
                translations: {
                  some: {
                    locale,
                    name: { contains: q.search, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const store = q.storeId
      ? await this.prisma.store.findFirst({
          where: { id: q.storeId, businessId },
          select: { id: true, timezone: true, business: { select: { timezone: true } } },
        })
      : null;
    if (q.storeId && !store) throw new BadRequestException('Invalid store');
    const timezone = store?.timezone ?? store?.business.timezone ?? 'UTC';

    const [data, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip: q.skip,
        take: q.limit,
        orderBy: { name: 'asc' },
        include: {
          categories: { select: { id: true, name: true } },
          tax: { select: { id: true, name: true, rate: true } },
          translations: { where: { locale } },
          modifierGroups: MENU_GROUPS,
          ...(q.storeId
            ? { menuAvailability: { where: { storeId: q.storeId } } }
            : {}),
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    const rows = data.map((product) => {
      const availability = 'menuAvailability' in product
        ? (product.menuAvailability as {
            isAvailable: boolean;
            isSoldOut: boolean;
            availableFrom: string | null;
            availableTo: string | null;
            daysOfWeek: number[];
            sortOrder: number;
          }[])[0] ?? null
        : null;
      const translation = product.translations[0];
      const groupsOut = product.modifierGroups
        .filter((g) => g.options.length > 0)
        .map((g) => ({
          id: g.id,
          name: g.name,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          sortOrder: g.sortOrder,
          options: g.options.map((o) => ({
            id: o.id,
            name: o.name,
            priceDelta: Number(o.priceDelta),
            sortOrder: o.sortOrder,
          })),
        }));
      const inWindow = availability
        ? isWithinSchedule(availability, timezone)
        : true;
      const orderable =
        product.isActive &&
        (!availability || (availability.isAvailable && !availability.isSoldOut)) &&
        inWindow;
      return {
        id: product.id,
        name: translation?.name ?? product.name,
        description: translation?.description ?? product.description,
        baseName: product.name,
        translated: Boolean(translation),
        sku: product.sku,
        barcode: product.barcode,
        imageUrl: product.imageUrl,
        unit: product.unit,
        sellingPrice: Number(product.sellingPrice),
        taxRate: Number(product.taxRate),
        isTaxable: product.isTaxable,
        stockTracked: product.stockTracked,
        categories: product.categories,
        tax: product.tax
          ? { id: product.tax.id, name: product.tax.name, rate: Number(product.tax.rate) }
          : null,
        modifierGroups: groupsOut,
        availability: availability
          ? {
              isAvailable: availability.isAvailable,
              isSoldOut: availability.isSoldOut,
              availableFrom: availability.availableFrom,
              availableTo: availability.availableTo,
              daysOfWeek: availability.daysOfWeek,
              sortOrder: availability.sortOrder,
            }
          : null,
        orderable,
      };
    });

    const result = paginate(rows, total, q.page, q.limit);
    if (q.orderableOnly) {
      result.data = result.data.filter((r) => r.orderable);
      result.meta.total = result.data.length;
      result.meta.pages = 1;
    }
    return result;
  }

  async item(businessId: string, productId: string, storeId?: string, locale = 'en') {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId },
      include: {
        categories: { select: { id: true, name: true } },
        tax: { select: { id: true, name: true, rate: true } },
        translations: true,
        modifierGroups: MENU_GROUPS,
        menuAvailability: true,
        stockItems: { select: { storeId: true, quantity: true } },
      },
    });
    if (!product) throw new NotFoundException('Menu item not found');
    const translation =
      product.translations.find((t) => t.locale === locale) ??
      product.translations.find((t) => t.locale.split('-')[0] === locale.split('-')[0]) ??
      null;
    return {
      ...product,
      sellingPrice: Number(product.sellingPrice),
      costPrice: Number(product.costPrice),
      taxRate: Number(product.taxRate),
      resolvedName: translation?.name ?? product.name,
      resolvedDescription: translation?.description ?? product.description,
      translations: product.translations.map((t) => ({
        locale: t.locale,
        name: t.name,
        description: t.description,
      })),
      modifierGroups: product.modifierGroups
        .filter((g) => g.options.length > 0)
        .map((g) => ({
          ...g,
          options: g.options.map((o) => ({
            ...o,
            priceDelta: Number(o.priceDelta),
          })),
        })),
      availability: storeId
        ? (product.menuAvailability.find((a) => a.storeId === storeId) ?? null)
        : product.menuAvailability,
    };
  }

  // ---- Translations -------------------------------------------------------

  async setTranslations(
    businessId: string,
    productId: string,
    dto: SetTranslationsDto,
  ) {
    await this.assertProduct(businessId, productId);
    const seen = new Set<string>();
    for (const t of dto.translations) {
      const key = t.locale.toLowerCase();
      if (seen.has(key)) {
        throw new BadRequestException(`Duplicate translation for "${t.locale}"`);
      }
      seen.add(key);
    }
    await this.prisma.$transaction(async (tx) => {
      // Replace the language set wholesale: sending the full list is what
      // lets a language be removed, not just added or edited.
      await tx.productTranslation.deleteMany({
        where: {
          productId,
          locale: { notIn: dto.translations.map((t) => t.locale) },
        },
      });
      for (const t of dto.translations) {
        await tx.productTranslation.upsert({
          where: { productId_locale: { productId, locale: t.locale } },
          create: {
            productId,
            locale: t.locale,
            name: t.name,
            description: t.description,
          },
          update: { name: t.name, description: t.description },
        });
      }
    });
    return this.prisma.productTranslation.findMany({
      where: { productId },
      orderBy: { locale: 'asc' },
    });
  }

  // ---- Modifier groups ----------------------------------------------------

  async createGroup(
    businessId: string,
    productId: string,
    dto: CreateModifierGroupDto,
  ) {
    await this.assertProduct(businessId, productId);
    this.assertQuota(dto.minSelect ?? 0, dto.maxSelect ?? 1);
    return this.prisma.modifierGroup.create({
      data: {
        businessId,
        productId,
        name: dto.name,
        minSelect: dto.minSelect ?? 0,
        maxSelect: dto.maxSelect ?? 1,
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
        ...(dto.options?.length
          ? {
              options: {
                create: dto.options.map((o) => ({
                  name: o.name,
                  priceDelta: o.priceDelta ?? 0,
                  sortOrder: o.sortOrder ?? 0,
                  isActive: o.isActive ?? true,
                })),
              },
            }
          : {}),
      },
      include: { options: { orderBy: { sortOrder: 'asc' } } },
    });
  }

  async updateGroup(
    businessId: string,
    groupId: string,
    dto: UpdateModifierGroupDto,
  ) {
    const group = await this.prisma.modifierGroup.findFirst({
      where: { id: groupId, businessId },
    });
    if (!group) throw new NotFoundException('Modifier group not found');
    const min = dto.minSelect ?? group.minSelect;
    const max = dto.maxSelect ?? group.maxSelect;
    this.assertQuota(min, max);
    return this.prisma.modifierGroup.update({
      where: { id: groupId },
      data: dto,
      include: { options: { orderBy: { sortOrder: 'asc' } } },
    });
  }

  async removeGroup(businessId: string, groupId: string) {
    const group = await this.prisma.modifierGroup.findFirst({
      where: { id: groupId, businessId },
      select: { id: true },
    });
    if (!group) throw new NotFoundException('Modifier group not found');
    await this.prisma.modifierGroup.delete({ where: { id: groupId } });
    return { message: 'Modifier group removed' };
  }

  async addOption(
    businessId: string,
    groupId: string,
    dto: CreateModifierOptionDto,
  ) {
    await this.assertGroup(businessId, groupId);
    return this.prisma.modifierOption.create({
      data: {
        groupId,
        name: dto.name,
        priceDelta: dto.priceDelta ?? 0,
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateOption(
    businessId: string,
    optionId: string,
    dto: UpdateModifierOptionDto,
  ) {
    const option = await this.prisma.modifierOption.findFirst({
      where: { id: optionId, group: { businessId } },
      select: { id: true },
    });
    if (!option) throw new NotFoundException('Modifier option not found');
    return this.prisma.modifierOption.update({
      where: { id: optionId },
      data: dto,
    });
  }

  async removeOption(businessId: string, optionId: string) {
    const option = await this.prisma.modifierOption.findFirst({
      where: { id: optionId, group: { businessId } },
      select: { id: true },
    });
    if (!option) throw new NotFoundException('Modifier option not found');
    await this.prisma.modifierOption.delete({ where: { id: optionId } });
    return { message: 'Modifier option removed' };
  }

  // ---- Branch availability -----------------------------------------------

  listAvailability(businessId: string, productId: string) {
    return this.prisma.productStoreAvailability.findMany({
      where: { businessId, productId },
      orderBy: { storeId: 'asc' },
    });
  }

  async setAvailability(
    businessId: string,
    productId: string,
    storeId: string,
    dto: SetAvailabilityDto,
  ) {
    await this.assertProduct(businessId, productId);
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, businessId },
      select: { id: true },
    });
    if (!store) throw new BadRequestException('Invalid store');

    const data = {
      ...(dto.isAvailable !== undefined ? { isAvailable: dto.isAvailable } : {}),
      ...(dto.isSoldOut !== undefined ? { isSoldOut: dto.isSoldOut } : {}),
      ...(dto.availableFrom !== undefined
        ? { availableFrom: dto.availableFrom }
        : {}),
      ...(dto.availableTo !== undefined ? { availableTo: dto.availableTo } : {}),
      ...(dto.daysOfWeek !== undefined ? { daysOfWeek: dto.daysOfWeek } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    };

    const row = await this.prisma.productStoreAvailability.upsert({
      where: { storeId_productId: { storeId, productId } },
      update: data,
      create: {
        businessId,
        storeId,
        productId,
        isAvailable: dto.isAvailable ?? true,
        isSoldOut: dto.isSoldOut ?? false,
        availableFrom: dto.availableFrom ?? null,
        availableTo: dto.availableTo ?? null,
        daysOfWeek: dto.daysOfWeek ?? [],
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    // Availability implies the branch carries the item; a zero-quantity
    // StockItem row is what "carries" means everywhere else.
    await this.prisma.stockItem.upsert({
      where: { storeId_productId: { storeId, productId } },
      create: { businessId, storeId, productId, quantity: 0 },
      update: {},
    });
    return row;
  }

  // ---- helpers ------------------------------------------------------------

  private async assertProduct(businessId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId },
      select: { id: true },
    });
    if (!product) throw new BadRequestException('Invalid menu item');
  }

  private async assertGroup(businessId: string, groupId: string) {
    const group = await this.prisma.modifierGroup.findFirst({
      where: { id: groupId, businessId },
      select: { id: true },
    });
    if (!group) throw new BadRequestException('Invalid modifier group');
  }

  private assertQuota(min: number, max: number) {
    if (min > max) {
      throw new BadRequestException(
        'The minimum number of choices cannot exceed the maximum',
      );
    }
  }
}
