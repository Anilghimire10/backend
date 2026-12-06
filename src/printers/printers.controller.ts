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
import { PrintersService } from './printers.service';
import {
  CreatePrinterDto,
  QueryPrintersDto,
  UpdatePrinterDto,
} from './dto/printer.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

const ADMIN = [UserRole.OWNER, UserRole.MANAGER];

@ApiTags('printers')
@ApiBearerAuth()
@Roles(...ADMIN)
@Controller('printers')
export class PrintersController {
  constructor(private readonly printers: PrintersService) {}

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreatePrinterDto) {
    return this.printers.create(u, dto);
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: QueryPrintersDto) {
    return this.printers.list(u, q);
  }

  @Patch(':id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePrinterDto,
  ) {
    return this.printers.update(u, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.printers.remove(u, id);
  }
}
