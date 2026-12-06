import { Module } from '@nestjs/common';
import { SalesService } from './sales.service';
import { SalesController } from './sales.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { ShiftsModule } from '../shifts/shifts.module';
import { PaymentsModule } from '../payments/payments.module';
import { RecipesModule } from '../recipes/recipes.module';

@Module({
  imports: [InventoryModule, ShiftsModule, PaymentsModule, RecipesModule],
  controllers: [SalesController],
  providers: [SalesService],
  // Dining reuses the exact checkout pricing and (later) finalisation.
  exports: [SalesService],
})
export class SalesModule {}
