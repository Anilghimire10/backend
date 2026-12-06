import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SaleStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/types/auth-user';
import { allowsFraction, normalizeUnit } from '../common/units';
import { paginate } from '../common/dto/pagination.dto';
import {
  QueryRecipesDto,
  RecipeUsageQueryDto,
  SetRecipeDto,
} from './dto/recipe.dto';

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface RecipeNeed {
  productId: string;
  quantity: number;
}

export interface StockWarning {
  ingredientProductId: string;
  name: string;
  unit: string;
  needed: number;
  available: number;
  shortfall: number;
}

@Injectable()
export class RecipesService {
  constructor(private prisma: PrismaService) {}

  async list(user: AuthUser, q: QueryRecipesDto) {
    const where: Prisma.RecipeWhereInput = {
      businessId: user.businessId,
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { product: { name: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.recipe.findMany({
        where,
        skip: q.skip,
        take: q.limit,
        orderBy: { updatedAt: 'desc' },
        include: {
          product: {
            select: { id: true, name: true, unit: true, sellingPrice: true, isActive: true },
          },
          items: {
            include: {
              ingredient: {
                select: {
                  id: true,
                  name: true,
                  unit: true,
                  costPrice: true,
                  stockTracked: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.recipe.count({ where }),
    ]);
    return paginate(
      data.map((recipe) => ({
        ...recipe,
        costPerUnit: this.costOf(recipe.items),
      })),
      total,
      q.page,
      q.limit,
    );
  }

  async byProduct(user: AuthUser, productId: string) {
    const recipe = await this.prisma.recipe.findFirst({
      where: { businessId: user.businessId, productId },
      include: {
        product: { select: { id: true, name: true, unit: true, sellingPrice: true } },
        items: {
          include: {
            ingredient: {
              select: {
                id: true,
                name: true,
                unit: true,
                costPrice: true,
                stockTracked: true,
              },
            },
          },
        },
      },
    });
    if (!recipe) throw new NotFoundException('This menu item has no recipe');
    return { ...recipe, costPerUnit: this.costOf(recipe.items) };
  }

  /**
   * Replace a dish's recipe. The whole set is sent at once so an ingredient
   * can be removed as well as added; validation happens before any write.
   */
  async setForProduct(user: AuthUser, productId: string, dto: SetRecipeDto) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: user.businessId },
      select: { id: true, name: true },
    });
    if (!product) throw new BadRequestException('Invalid menu item');

    const ids = dto.items.map((i) => i.ingredientProductId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('An ingredient is listed more than once');
    }
    if (ids.includes(productId)) {
      throw new BadRequestException('A dish cannot be an ingredient of itself');
    }
    const ingredients = await this.prisma.product.findMany({
      where: { id: { in: ids }, businessId: user.businessId },
      select: { id: true, name: true, unit: true, stockTracked: true },
    });
    if (ingredients.length !== ids.length) {
      throw new BadRequestException('One or more ingredients are invalid');
    }
    const byId = new Map(ingredients.map((i) => [i.id, i]));
    const rows = dto.items.map((item) => {
      const ingredient = byId.get(item.ingredientProductId)!;
      if (!ingredient.stockTracked) {
        throw new BadRequestException(
          `"${ingredient.name}" does not hold its own stock, so it cannot be a recipe ingredient`,
        );
      }
      const unit = normalizeUnit(item.unit ?? ingredient.unit);
      if (!unit || unit !== normalizeUnit(ingredient.unit)) {
        throw new BadRequestException(
          `Ingredient "${ingredient.name}" is measured in ${ingredient.unit}`,
        );
      }
      if (!allowsFraction(unit) && !Number.isInteger(item.quantity)) {
        throw new BadRequestException(
          `"${ingredient.name}" is a whole-unit ingredient, so its quantity must be a whole number`,
        );
      }
      if (item.quantity <= 0) {
        throw new BadRequestException('Recipe quantities must be positive');
      }
      return {
        ingredientProductId: ingredient.id,
        quantity: item.quantity,
        unit,
      };
    });

    return this.prisma.$transaction(async (tx) => {
      const recipe = await tx.recipe.upsert({
        where: { productId },
        create: {
          businessId: user.businessId,
          productId,
          name: dto.name,
          isActive: dto.isActive ?? true,
        },
        update: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await tx.recipeItem.deleteMany({ where: { recipeId: recipe.id } });
      await tx.recipeItem.createMany({
        data: rows.map((r) => ({ ...r, recipeId: recipe.id })),
      });
      return tx.recipe.findUniqueOrThrow({
        where: { id: recipe.id },
        include: {
          product: { select: { id: true, name: true, unit: true, sellingPrice: true } },
          items: { include: { ingredient: true } },
        },
      });
    });
  }

  async removeForProduct(user: AuthUser, productId: string) {
    const recipe = await this.prisma.recipe.findFirst({
      where: { businessId: user.businessId, productId },
      select: { id: true },
    });
    if (!recipe) throw new NotFoundException('This menu item has no recipe');
    await this.prisma.recipe.delete({ where: { id: recipe.id } });
    return { message: 'Recipe removed' };
  }

  // ---- Costing and reporting ---------------------------------------------

  private costOf(
    items: { quantity: unknown; ingredient: { costPrice: unknown } }[],
  ) {
    return round2(
      items.reduce(
        (sum, i) => sum + Number(i.quantity) * Number(i.ingredient.costPrice),
        0,
      ),
    );
  }

  async cost(user: AuthUser, productId: string) {
    const recipe = await this.prisma.recipe.findFirst({
      where: { businessId: user.businessId, productId },
      include: {
        product: { select: { id: true, name: true, sellingPrice: true } },
        items: { include: { ingredient: { select: { id: true, name: true, unit: true, costPrice: true } } } },
      },
    });
    if (!recipe) throw new NotFoundException('This menu item has no recipe');
    const cost = this.costOf(recipe.items);
    const sellingPrice = Number(recipe.product.sellingPrice);
    return {
      productId,
      productName: recipe.product.name,
      cost,
      sellingPrice,
      margin: round2(sellingPrice - cost),
      marginPercent:
        sellingPrice > 0 ? round2(((sellingPrice - cost) / sellingPrice) * 100) : null,
      items: recipe.items.map((i) => ({
        ingredientProductId: i.ingredientProductId,
        name: i.ingredient.name,
        unit: i.unit,
        quantity: Number(i.quantity),
        unitCost: Number(i.ingredient.costPrice),
        lineCost: round2(Number(i.quantity) * Number(i.ingredient.costPrice)),
      })),
    };
  }

  /**
   * Ingredient usage over completed sales, net of returns. Held carts and
   * fully-returned lines contribute nothing.
   */
  async usage(user: AuthUser, q: RecipeUsageQueryDto) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from
      ? new Date(q.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (from > to) throw new BadRequestException('The start date is after the end date');

    const recipes = await this.prisma.recipe.findMany({
      where: {
        businessId: user.businessId,
        ...(q.productId ? { productId: q.productId } : {}),
      },
      include: {
        product: { select: { id: true, name: true } },
        items: {
          include: {
            ingredient: { select: { id: true, name: true, unit: true, costPrice: true } },
          },
        },
      },
    });
    if (recipes.length === 0) {
      return { from, to, rows: [], totals: [] };
    }
    const saleItems = await this.prisma.saleItem.findMany({
      where: {
        productId: { in: recipes.map((r) => r.productId) },
        sale: {
          businessId: user.businessId,
          ...(q.storeId ? { storeId: q.storeId } : {}),
          status: { notIn: [SaleStatus.HELD, SaleStatus.RETURNED] },
          createdAt: { gte: from, lte: to },
        },
      },
      select: {
        productId: true,
        quantity: true,
        returnedQty: true,
        sale: { select: { id: true, createdAt: true } },
      },
    });
    const sold = new Map<string, number>();
    const byDayProduct = new Map<
      string,
      { date: string; productId: string; quantity: number }
    >();
    for (const item of saleItems) {
      const net = round3(Number(item.quantity) - Number(item.returnedQty));
      if (net <= 0) continue;
      sold.set(item.productId, (sold.get(item.productId) ?? 0) + net);
      const date = item.sale.createdAt.toISOString().slice(0, 10);
      const key = `${date}:${item.productId}`;
      const row = byDayProduct.get(key) ?? {
        date,
        productId: item.productId,
        quantity: 0,
      };
      row.quantity = round3(row.quantity + net);
      byDayProduct.set(key, row);
    }

    const rows = recipes.flatMap((recipe) =>
      recipe.items.map((ri) => {
        const dishQty = sold.get(recipe.productId) ?? 0;
        const quantity = round3(dishQty * Number(ri.quantity));
        return {
          productId: recipe.productId,
          productName: recipe.product.name,
          ingredientProductId: ri.ingredientProductId,
          ingredientName: ri.ingredient.name,
          unit: ri.unit,
          dishesSold: dishQty,
          quantity,
          cost: round2(quantity * Number(ri.ingredient.costPrice)),
        };
      }),
    );
    const totalsMap = new Map<
      string,
      {
        ingredientProductId: string;
        ingredientName: string;
        unit: string;
        quantity: number;
        cost: number;
      }
    >();
    for (const row of rows) {
      const t = totalsMap.get(row.ingredientProductId) ?? {
        ingredientProductId: row.ingredientProductId,
        ingredientName: row.ingredientName,
        unit: row.unit,
        quantity: 0,
        cost: 0,
      };
      t.quantity = round3(t.quantity + row.quantity);
      t.cost = round2(t.cost + row.cost);
      totalsMap.set(row.ingredientProductId, t);
    }
    return {
      from,
      to,
      byDay: [...byDayProduct.values()],
      rows,
      totals: [...totalsMap.values()],
    };
  }

  // ---- Integration helpers ------------------------------------------------

  /**
   * Recipes for a set of products, keyed by dish id. Used by checkout so the
   * ingredient deduction reads the same rows the recipe editor wrote.
   */
  async recipeMapForProducts(businessId: string, productIds: string[]) {
    if (productIds.length === 0) {
      return new Map<string, { id: string; items: { ingredientProductId: string; quantity: number }[] }>();
    }
    const recipes = await this.prisma.recipe.findMany({
      where: {
        businessId,
        productId: { in: [...new Set(productIds)] },
        isActive: true,
      },
      select: {
        id: true,
        productId: true,
        items: { select: { ingredientProductId: true, quantity: true } },
      },
    });
    return new Map(
      recipes.map((r) => [
        r.productId,
        {
          id: r.id,
          items: r.items.map((i) => ({
            ingredientProductId: i.ingredientProductId,
            quantity: Number(i.quantity),
          })),
        },
      ]),
    );
  }

  /**
   * Shortages to warn about before firing or closing a check. This never
   * blocks service: it returns what would run out, and checkout still decides
   * whether to allow negative stock.
   */
  async warningsForItems(
    businessId: string,
    storeId: string,
    items: RecipeNeed[],
  ): Promise<StockWarning[]> {
    const recipeMap = await this.recipeMapForProducts(
      businessId,
      items.map((i) => i.productId),
    );
    const needed = new Map<string, number>();
    for (const item of items) {
      const recipe = recipeMap.get(item.productId);
      if (!recipe) continue;
      for (const ri of recipe.items) {
        needed.set(
          ri.ingredientProductId,
          round3((needed.get(ri.ingredientProductId) ?? 0) + ri.quantity * item.quantity),
        );
      }
    }
    if (needed.size === 0) return [];
    const ids = [...needed.keys()];
    const [ingredients, stock] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: ids }, businessId },
        select: { id: true, name: true, unit: true },
      }),
      this.prisma.stockItem.findMany({
        where: { storeId, productId: { in: ids } },
        select: { productId: true, quantity: true },
      }),
    ]);
    const ingredientMap = new Map(ingredients.map((i) => [i.id, i]));
    const stockMap = new Map(stock.map((s) => [s.productId, Number(s.quantity)]));
    return ids
      .map((id) => {
        const ingredient = ingredientMap.get(id);
        const want = needed.get(id) ?? 0;
        const available = stockMap.get(id) ?? 0;
        return {
          ingredientProductId: id,
          name: ingredient?.name ?? id,
          unit: ingredient?.unit ?? '',
          needed: want,
          available,
          shortfall: round3(Math.max(0, want - available)),
        };
      })
      .filter((w) => w.shortfall > 0);
  }
}
