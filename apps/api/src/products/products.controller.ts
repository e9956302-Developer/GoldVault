import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsBoolean, IsNumberString, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { ProductsService } from './products.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class ProductDto {
  @IsString() @MinLength(1) name: string;
  // Accepted for back-compat only: SKU is auto-created server-side
  // (1, 2, 3 per home branch) and immutable; sent values are ignored.
  @IsOptional() @IsString() sku?: string;
  @IsOptional() @IsNumberString() waste?: string;
  @IsOptional() @IsNumberString() impurity?: string;
  @IsOptional() @IsNumberString() div_factor?: string;
  @IsOptional() @IsNumberString() mul_factor?: string;
  @IsOptional() @IsNumberString() per_gram_lab?: string;
  // labour_jeweller removed (owner, 16 Dec 2026) — whitelist strips it if sent.
  @IsOptional() @IsBoolean() is_scrap?: boolean;
  @IsOptional() @IsUUID() category_id?: string | null;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}
class CategoryDto {
  @IsString() @MinLength(1) name: string;
  @IsOptional() @IsString() code?: string | null;
}
class SeedStandardDto {
  @IsOptional() @IsUUID() branchId?: string | null;
}

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('search') search = '',
    @Query('limit') limit = '100',
    @Query('offset') offset = '0',
    @Query('categoryId') categoryId = '',
    @Query('deleted') deleted = '',
    @Query('picker') picker = '',
  ) {
    return this.products.list(user, search, Math.min(Number(limit) || 100, 10000), Number(offset) || 0, categoryId, deleted === '1', picker === '1');
  }
  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.products.summary(user);
  }
  // Counter-wise inventory: product x branch x counter rows with
  // branch totals + company total (migration 0079).
  @Get('inventory')
  inventory(
    @CurrentUser() user: AuthedUser,
    @Query('branchId') branchId?: string,
    @Query('counterId') counterId?: string,
    @Query('productId') productId?: string,
  ) {
    return this.products.inventory(user, { branchId, counterId, productId });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: ProductDto) {
    return this.products.create(user, dto as any);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: Partial<ProductDto>) {
    return this.products.update(user, id, dto as any);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.products.softDelete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.products.restore(user, id);
  }
  @Get(':id/history')
  history(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.products.history(user, id);
  }
}

@Controller('product-categories')
export class ProductCategoriesController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('deleted') deleted?: string) {
    return this.products.listCategories(user, deleted === '1' || deleted === 'true');
  }
  // Suggested 2-letters+digit code for a typed name (Bacha Ring -> RG2).
  @Get('suggested-code')
  suggestedCode(
    @CurrentUser() user: AuthedUser,
    @Query('name') name = '',
    @Query('excludeId') excludeId = '',
  ) {
    return this.products.suggestedCategoryCode(user, name, excludeId || null);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.products.restoreCategory(user, id);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CategoryDto) {
    return this.products.createCategory(user, dto.name, dto.code);
  }
  @Post('seed-standard')
  seedStandard(@CurrentUser() user: AuthedUser, @Body() dto: SeedStandardDto) {
    return this.products.seedStandardCategories(user, dto?.branchId);
  }
  @Patch(':id')
  rename(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CategoryDto) {
    return this.products.renameCategory(user, id, dto.name, dto.code);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.products.deleteCategory(user, id, dto.reason);
  }
}
