import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { RecipesService } from './recipes.service';
import {
  QueryRecipesDto,
  RecipeCostQueryDto,
  RecipeUsageQueryDto,
  SetRecipeDto,
} from './dto/recipe.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

const FLOOR = [UserRole.OWNER, UserRole.MANAGER, UserRole.CASHIER];
const ADMIN = [UserRole.OWNER, UserRole.MANAGER];

@ApiTags('recipes')
@ApiBearerAuth()
@Controller('recipes')
export class RecipesController {
  constructor(private readonly recipes: RecipesService) {}

  @Roles(...FLOOR)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: QueryRecipesDto) {
    return this.recipes.list(u, q);
  }

  /** Ingredient usage over completed sales, net of returns. */
  @Roles(...FLOOR)
  @Get('usage')
  usage(@CurrentUser() u: AuthUser, @Query() q: RecipeUsageQueryDto) {
    return this.recipes.usage(u, q);
  }

  @Roles(...FLOOR)
  @Get('product/:productId')
  byProduct(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
  ) {
    return this.recipes.byProduct(u, productId);
  }

  @Roles(...FLOOR)
  @Get('product/:productId/cost')
  cost(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
    @Query() _q: RecipeCostQueryDto,
  ) {
    return this.recipes.cost(u, productId);
  }

  /** Replace the dish's whole ingredient list. */
  @Roles(...ADMIN)
  @Put('product/:productId')
  set(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
    @Body() dto: SetRecipeDto,
  ) {
    return this.recipes.setForProduct(u, productId, dto);
  }

  @Roles(...ADMIN)
  @Delete('product/:productId')
  remove(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
  ) {
    return this.recipes.removeForProduct(u, productId);
  }
}
