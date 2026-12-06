import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { DiningService } from './dining.service';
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
  SplitPreviewDto,
  SplitReportQueryDto,
  UpdateSessionDto,
  UpdateTableDto,
  VoidOrderItemDto,
} from './dto/dining.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

const FLOOR = [UserRole.OWNER, UserRole.MANAGER, UserRole.CASHIER];

@ApiTags('dining')
@ApiBearerAuth()
@Controller('dining')
export class DiningController {
  constructor(private readonly dining: DiningService) {}

  // ---- Tables -------------------------------------------------------------

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('tables')
  createTable(@CurrentUser() u: AuthUser, @Body() dto: CreateTableDto) {
    return this.dining.createTable(u, dto);
  }

  @Get('tables')
  listTables(@CurrentUser() u: AuthUser, @Query() q: QueryTablesDto) {
    return this.dining.listTables(u, q);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch('tables/:id')
  updateTable(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTableDto,
  ) {
    return this.dining.updateTable(u, id, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Delete('tables/:id')
  removeTable(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.dining.removeTable(u, id);
  }

  @Roles(...FLOOR)
  @Post('tables/:id/clean')
  cleanTable(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.dining.cleanTable(u, id);
  }

  // ---- Sessions -----------------------------------------------------------

  @Roles(...FLOOR)
  @Post('sessions')
  open(@CurrentUser() u: AuthUser, @Body() dto: OpenSessionDto) {
    return this.dining.openSession(u, dto);
  }

  @Roles(...FLOOR)
  @Get('sessions')
  list(@CurrentUser() u: AuthUser, @Query() q: QuerySessionsDto) {
    return this.dining.listSessions(u, q);
  }

  @Roles(...FLOOR)
  @Get('sessions/:id')
  findOne(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.dining.findSession(u, id);
  }

  /** Ingredients that would run out before this check is paid. */
  @Roles(...FLOOR)
  @Get('sessions/:id/stock-check')
  stockCheck(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.dining.stockCheck(u, id);
  }

  /** What each payer would owe on an equal or item split. Writes nothing. */
  @Roles(...FLOOR)
  @Post('sessions/:id/split-preview')
  splitPreview(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: SplitPreviewDto,
  ) {
    return this.dining.splitPreview(u, id, dto);
  }

  /** Settle a check (full, equal split or item split) and close the table. */
  @Roles(...FLOOR)
  @Post('sessions/:id/checkout')
  checkout(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: CheckoutSessionDto,
  ) {
    return this.dining.checkout(u, id, dto);
  }

  /** How dining checks were settled, including multi-payer item splits. */
  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Get('split-report')
  splitReport(@CurrentUser() u: AuthUser, @Query() q: SplitReportQueryDto) {
    return this.dining.splitReport(u, q);
  }

  @Roles(...FLOOR)
  @Patch('sessions/:id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateSessionDto,
  ) {
    return this.dining.updateSession(u, id, dto);
  }

  @Roles(...FLOOR)
  @Post('sessions/:id/items')
  addItems(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: AddSessionItemsDto,
  ) {
    return this.dining.addItems(u, id, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('sessions/:id/items/:itemId/void')
  voidItem(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: VoidOrderItemDto,
  ) {
    return this.dining.voidItem(u, id, itemId, dto.reason);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('sessions/:id/move')
  move(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: MoveSessionDto,
  ) {
    return this.dining.moveSession(u, id, dto);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('sessions/:id/combine')
  combine(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: CombineSessionDto,
  ) {
    return this.dining.combineSessions(u, id, dto);
  }

  @Roles(...FLOOR)
  @Post('sessions/:id/close')
  close(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: CloseSessionDto,
  ) {
    return this.dining.closeSession(u, id, dto);
  }
}
