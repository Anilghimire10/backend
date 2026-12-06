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
import { KitchenService } from './kitchen.service';
import {
  CreateStationDto,
  QueryStationsDto,
  QueryTicketsDto,
  SetStationProductsDto,
  SetTicketStatusDto,
  UpdateStationDto,
} from './dto/kitchen.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

const FLOOR = [UserRole.OWNER, UserRole.MANAGER, UserRole.CASHIER];
const ADMIN = [UserRole.OWNER, UserRole.MANAGER];

@ApiTags('kitchen')
@ApiBearerAuth()
@Controller('kitchen')
export class KitchenController {
  constructor(private readonly kitchen: KitchenService) {}

  // ---- Stations -----------------------------------------------------------

  @Roles(...ADMIN)
  @Post('stations')
  createStation(@CurrentUser() u: AuthUser, @Body() dto: CreateStationDto) {
    return this.kitchen.createStation(u, dto);
  }

  @Roles(...FLOOR)
  @Get('stations')
  listStations(@CurrentUser() u: AuthUser, @Query() q: QueryStationsDto) {
    return this.kitchen.listStations(u, q);
  }

  @Roles(...ADMIN)
  @Patch('stations/:id')
  updateStation(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateStationDto,
  ) {
    return this.kitchen.updateStation(u, id, dto);
  }

  @Roles(...ADMIN)
  @Delete('stations/:id')
  removeStation(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.kitchen.removeStation(u, id);
  }

  @Roles(...ADMIN)
  @Put('stations/:id/products')
  setStationProducts(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: SetStationProductsDto,
  ) {
    return this.kitchen.setStationProducts(u, id, dto);
  }

  // ---- Tickets ------------------------------------------------------------

  /** Fire every unsent line on a check (one ticket per station). */
  @Roles(...FLOOR)
  @Post('sessions/:sessionId/send')
  sendRound(@CurrentUser() u: AuthUser, @Param('sessionId') sessionId: string) {
    return this.kitchen.sendRound(u, sessionId);
  }

  /** Poll this from the KDS, optionally filtered to one station. */
  @Roles(...FLOOR)
  @Get('tickets')
  listTickets(@CurrentUser() u: AuthUser, @Query() q: QueryTicketsDto) {
    return this.kitchen.listTickets(u, q);
  }

  @Roles(...FLOOR)
  @Get('tickets/:id')
  findTicket(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.kitchen.findTicket(u, id);
  }

  @Roles(...FLOOR)
  @Patch('tickets/:id/status')
  setStatus(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: SetTicketStatusDto,
  ) {
    return this.kitchen.setTicketStatus(u, id, dto);
  }

  /** Service-side view of a check: every ticket and item state. */
  @Roles(...FLOOR)
  @Get('sessions/:sessionId/status')
  sessionStatus(
    @CurrentUser() u: AuthUser,
    @Param('sessionId') sessionId: string,
  ) {
    return this.kitchen.sessionStatus(u, sessionId);
  }
}
