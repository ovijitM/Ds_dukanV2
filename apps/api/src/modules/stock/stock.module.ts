import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { StockItem, StockItemSchema } from './schemas/stock-item.schema';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: StockItem.name, schema: StockItemSchema }]),
    CatalogModule,
  ],
  controllers: [StockController],
  providers: [StockService],
  exports: [MongooseModule, StockService],
})
export class StockModule {}
