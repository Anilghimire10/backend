import { Module } from '@nestjs/common';
import { DiningService } from './dining.service';
import { DiningController } from './dining.controller';
import { SalesModule } from '../sales/sales.module';
import { RecipesModule } from '../recipes/recipes.module';

@Module({
  imports: [SalesModule, RecipesModule],
  controllers: [DiningController],
  providers: [DiningService],
  exports: [DiningService],
})
export class DiningModule {}
