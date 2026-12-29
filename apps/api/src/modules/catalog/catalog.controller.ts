import {
  CreateCategoryDto,
  createCategorySchema,
  CreatePackageDto,
  createPackageSchema,
  CreateProductDto,
  createProductSchema,
  Permission,
  UpdateCategoryDto,
  updateCategorySchema,
  UpdatePackageDto,
  updatePackageSchema,
  UpdateProductDto,
  updateProductSchema,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CatalogSeedService, CatalogSeedSummary } from './catalog-seed.service';
import { CategoriesService, CategoryView } from './categories.service';
import { PackagesService, PackageView } from './packages.service';
import { ProductsService, ProductView } from './products.service';

@Controller('catalog')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class CatalogController {
  constructor(
    private readonly categoriesService: CategoriesService,
    private readonly productsService: ProductsService,
    private readonly packagesService: PackagesService,
    private readonly catalogSeedService: CatalogSeedService,
  ) {}

  private toActor(staff: AuthenticatedStaff) {
    return {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    };
  }

  @Get('categories')
  @RequirePermissions(Permission.DASHBOARD_VIEW)
  async listCategories(): Promise<{ items: CategoryView[] }> {
    return { items: await this.categoriesService.findAll() };
  }

  @Post('categories')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async createCategory(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createCategorySchema)) dto: CreateCategoryDto,
  ): Promise<CategoryView> {
    return this.categoriesService.create(dto, this.toActor(staff));
  }

  @Patch('categories/:id')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async updateCategory(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCategorySchema)) dto: UpdateCategoryDto,
  ): Promise<CategoryView> {
    return this.categoriesService.update(id, dto, this.toActor(staff));
  }

  @Delete('categories/:id')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async deleteCategory(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.categoriesService.remove(id, this.toActor(staff));
  }

  @Get('products')
  @RequirePermissions(Permission.DASHBOARD_VIEW)
  async listProducts(@Query('categoryId') categoryId?: string): Promise<{ items: ProductView[] }> {
    return { items: await this.productsService.findAll(categoryId) };
  }

  @Post('products')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async createProduct(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createProductSchema)) dto: CreateProductDto,
  ): Promise<ProductView> {
    return this.productsService.create(dto, this.toActor(staff));
  }

  @Patch('products/:id')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async updateProduct(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateProductSchema)) dto: UpdateProductDto,
  ): Promise<ProductView> {
    return this.productsService.update(id, dto, this.toActor(staff));
  }

  @Delete('products/:id')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async deleteProduct(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.productsService.remove(id, this.toActor(staff));
  }

  @Get('packages')
  @RequirePermissions(Permission.DASHBOARD_VIEW)
  async listPackages(@Query('productId') productId?: string): Promise<{ items: PackageView[] }> {
    return { items: await this.packagesService.findAll(productId) };
  }

  @Post('packages')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async createPackage(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createPackageSchema)) dto: CreatePackageDto,
  ): Promise<PackageView> {
    return this.packagesService.create(dto, this.toActor(staff));
  }

  @Patch('packages/reorder')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async reorderPackages(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: { productId?: unknown; orderedPackageIds?: unknown },
  ): Promise<{ items: PackageView[] }> {
    if (typeof body?.productId !== 'string' || !Array.isArray(body?.orderedPackageIds)) {
      throw new BadRequestException('productId and orderedPackageIds array are required');
    }
    const items = await this.packagesService.reorder(
      body.productId,
      body.orderedPackageIds.map((id) => String(id)),
      this.toActor(staff),
    );
    return { items };
  }

  @Patch('packages/:id')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async updatePackage(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updatePackageSchema)) dto: UpdatePackageDto,
  ): Promise<PackageView> {
    return this.packagesService.update(id, dto, this.toActor(staff));
  }

  @Delete('packages/:id')
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async deletePackage(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.packagesService.remove(id, this.toActor(staff));
  }

  @Post('seed')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.CATALOG_MANAGE)
  async seed(@CurrentStaff() staff: AuthenticatedStaff): Promise<CatalogSeedSummary> {
    return this.catalogSeedService.seedDefaultTaxonomy(this.toActor(staff));
  }
}
