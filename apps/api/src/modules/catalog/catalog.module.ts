import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogSeedService } from './catalog-seed.service';
import { CatalogController } from './catalog.controller';
import { CategoriesService } from './categories.service';
import { PackagesService } from './packages.service';
import { ProductsService } from './products.service';
import { Category, CategorySchema } from './schemas/category.schema';
import { Package, PackageSchema } from './schemas/package.schema';
import { Product, ProductSchema } from './schemas/product.schema';
import { TelegramEmojiService } from './telegram-emoji.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Category.name, schema: CategorySchema },
      { name: Product.name, schema: ProductSchema },
      { name: Package.name, schema: PackageSchema },
    ]),
  ],
  controllers: [CatalogController],
  providers: [
    CategoriesService,
    ProductsService,
    PackagesService,
    CatalogSeedService,
    TelegramEmojiService,
  ],
  exports: [
    MongooseModule,
    CategoriesService,
    ProductsService,
    PackagesService,
    CatalogSeedService,
    TelegramEmojiService,
  ],
})
export class CatalogModule {}
