import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { MenuService } from './menu.service';
import {
  CreateModifierGroupDto,
  CreateModifierOptionDto,
  QueryMenuDto,
  SetAvailabilityForStoreDto,
  SetTranslationsDto,
  UpdateModifierGroupDto,
  UpdateModifierOptionDto,
} from './dto/menu.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';
import { scopeToStore } from '../common/store-scope';

@ApiTags('menu')
@ApiBearerAuth()
@Controller('menu')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  /** The sellable menu, with localized text and modifier choices. */
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: QueryMenuDto) {
    q.storeId = scopeToStore(u, q.storeId);
    return this.menu.list(u.businessId, q);
  }

  /** One menu item with every translation, modifier and branch override. */
  @Get('items/:productId')
  item(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
    @Query('storeId') storeId?: string,
    @Query('locale') locale?: string,
  ) {
    return this.menu.item(u.businessId, productId, storeId, locale);
  }

  /** Replace the non-English names/descriptions for an item. */
  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Put('items/:productId/translations')
  setTranslations(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
    @Body() dto: SetTranslationsDto,
  ) {
    return this.menu.setTranslations(u.businessId, productId, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('items/:productId/modifier-groups')
  createGroup(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
    @Body() dto: CreateModifierGroupDto,
  ) {
    return this.menu.createGroup(u.businessId, productId, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch('modifier-groups/:groupId')
  updateGroup(
    @CurrentUser() u: AuthUser,
    @Param('groupId') groupId: string,
    @Body() dto: UpdateModifierGroupDto,
  ) {
    return this.menu.updateGroup(u.businessId, groupId, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Delete('modifier-groups/:groupId')
  removeGroup(@CurrentUser() u: AuthUser, @Param('groupId') groupId: string) {
    return this.menu.removeGroup(u.businessId, groupId);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('modifier-groups/:groupId/options')
  addOption(
    @CurrentUser() u: AuthUser,
    @Param('groupId') groupId: string,
    @Body() dto: CreateModifierOptionDto,
  ) {
    return this.menu.addOption(u.businessId, groupId, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch('modifier-options/:optionId')
  updateOption(
    @CurrentUser() u: AuthUser,
    @Param('optionId') optionId: string,
    @Body() dto: UpdateModifierOptionDto,
  ) {
    return this.menu.updateOption(u.businessId, optionId, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Delete('modifier-options/:optionId')
  removeOption(
    @CurrentUser() u: AuthUser,
    @Param('optionId') optionId: string,
  ) {
    return this.menu.removeOption(u.businessId, optionId);
  }

  /** Branch-level availability and serving schedule for one item. */
  @Get('items/:productId/availability')
  listAvailability(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
  ) {
    return this.menu.listAvailability(u.businessId, productId);
  }

  /** Cashiers may mark an item sold out from the register. */
  @Roles(UserRole.OWNER, UserRole.MANAGER, UserRole.CASHIER)
  @Put('items/:productId/availability')
  setAvailability(
    @CurrentUser() u: AuthUser,
    @Param('productId') productId: string,
    @Body() dto: SetAvailabilityForStoreDto,
  ) {
    return this.menu.setAvailability(
      u.businessId,
      productId,
      dto.storeId,
      dto,
    );
  }
}
