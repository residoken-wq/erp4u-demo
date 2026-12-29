import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Req, ForbiddenException, Inject, Optional } from '@nestjs/common';
import { ProductsService } from './products.service';
import { CreateVariantDto } from './dto/create-variant.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, RequireAnyPermission, AuthOnly, Perm, AnyPerm } from '../auth/permissions.decorator';
import { CorePackage, RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { stripCostPrice } from './cost-filter.helper';
import { canSeeBooking, stripBookingFields } from './booking-visibility.helper';
import {
  parseProductChildQuery,
  parseProductPageQuery,
  parseProductPrintQuery,
  parseProductSimilarQuery,
  parseProductSummaryQuery,
} from './products-page.util';
import { CostVisible } from '../auth/cost-visibility';
import { catalogActorFromRequest, catalogReasonFrom, parseIncludeInactive, stripCatalogActiveFlag } from '../common/utils/catalog-delete.util';

@Controller('products')
@CorePackage()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({
  modules: ['PRODUCT', 'PURCHASE', 'PRODUCTION', 'SALES', 'INVENTORY', 'FINANCE'],
  purchaseKeys: ['cost_per_unit'],
})
export class ProductsController {
  constructor(
    private readonly service: ProductsService,
    private readonly permCacheService: PermissionCacheService,
    @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
  ) { }

  // --- API PACKING SPECS (QUY CÁCH ĐÓNG GÓI) ---
  @RequirePermission('PRODUCT', 'can_view')
  @Perm('PRODUCT', 'view')
  @Get('packing-specs')
  getPackingSpecs(@Query('category_id') categoryId?: string, @Query('product_id') productId?: string, @Query('lite') lite?: string) {
    return this.service.getPackingSpecs({
      lite: lite === '1' || lite === 'true',
      category_id: categoryId ? Number(categoryId) : undefined,
      product_id: productId ? Number(productId) : undefined,
    });
  }

  @Perm('PRODUCT', 'create')
  @Post('packing-specs')
  @RequirePermission('PRODUCT', 'can_create')
  createPackingSpec(@Body() b: any) {
    return this.service.createPackingSpec(b);
  }

  @Perm('PRODUCT', 'update')
  @Put('packing-specs/:id')
  @RequirePermission('PRODUCT', 'can_update')
  updatePackingSpec(@Param('id') id: number, @Body() b: any) {
    return this.service.updatePackingSpec(Number(id), b);
  }

  @Perm('PRODUCT', 'delete')
  @Delete('packing-specs/:id')
  @RequirePermission('PRODUCT', 'can_delete')
  deletePackingSpec(@Param('id') id: number) {
    return this.service.deletePackingSpec(Number(id));
  }
  // ---------------------------------------------

  /** Booking động: cần gói Sản xuất và PRODUCTION:view; thiếu thì bỏ trường (không lỗi). */
  private async canSeeBooking(user: any): Promise<boolean> {
    return canSeeBooking(user, this.entitlements, this.permCacheService);
  }

  private async sanitizeBooking<T>(req: any, data: T): Promise<T> {
    if (!data) return data;
    return (await this.canSeeBooking(req?.user)) ? data : stripBookingFields(data);
  }

  private async canViewCost(req?: any): Promise<boolean> {
    return this.permCacheService.canViewCostPrice(req?.user, [
      'PRODUCT',
      'PURCHASE',
      'PRODUCTION',
      'SALES',
      'INVENTORY',
      'FINANCE',
    ]);
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get()
  async findAll(
    @Req() req?: any,
    @Query('include_inactive') includeInactive?: string,
    @Query('lite') lite?: string,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('category_id') categoryId?: string,
    @Query('kind') kind?: string,
    @Query('month') month?: string,
    @Query('compact') compact?: string,
    @Query('limit') limit?: string,
    @Query('roots_only') rootsOnly?: string,
    @Query('mode') mode?: string,
    @Query('duplicates') duplicates?: string,
    @Query('threshold') threshold?: string,
    @Query('same_category_only') sameCategoryOnly?: string,
    @Query('category_ids') categoryIds?: string,
  ) {
    if (page !== undefined) {
      const canViewCostPage = await this.canViewCost(req);
      const params = parseProductPageQuery(
        {
          page,
          page_size: pageSize,
          q,
          sort,
          category_id: categoryId,
          category_ids: categoryIds,
          kind,
          month,
          roots_only: rootsOnly,
          mode,
          duplicates,
          threshold,
          same_category_only: sameCategoryOnly,
          lite,
          compact,
          limit,
        },
        parseIncludeInactive(includeInactive),
        canViewCostPage,
      );
      const withBooking = await this.canSeeBooking(req?.user);
      const result = await this.service.findPage(params, { withBooking, canViewCost: canViewCostPage });
      return canViewCostPage ? result : stripCostPrice(result);
    }
    const isLite = lite === '1' || lite === 'true';
    const products = await this.service.findAll({
      activeOnly: !parseIncludeInactive(includeInactive),
      ...(isLite ? { lite: true } : {}),
    });
    if (isLite) {
      return this.sanitizeBooking(req, products);
    }
    const canViewCost = await this.canViewCost(req);
    return this.sanitizeBooking(req, canViewCost ? products : stripCostPrice(products));
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get('export')
  async exportPrint(
    @Req() req?: any,
    @Query('format') format?: string,
    @Query('price_mode') priceMode?: string,
    @Query('include_inactive') includeInactive?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('category_id') categoryId?: string,
    @Query('kind') kind?: string,
    @Query('mode') mode?: string,
    @Query('month') month?: string,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('lite') lite?: string,
    @Query('compact') compact?: string,
    @Query('limit') limit?: string,
    @Query('category_ids') categoryIds?: string,
  ) {
    // PAGING-PR7: in toàn tập, JSON thô (FE dựng HTML + escape như cũ). Quyền như GET /products.
    const canViewCost = await this.canViewCost(req);
    const params = parseProductPrintQuery(
      { format, price_mode: priceMode, q, sort, category_id: categoryId, category_ids: categoryIds, kind, mode, month, page, page_size: pageSize, lite, compact, limit },
      parseIncludeInactive(includeInactive),
      canViewCost,
    );
    if (params.priceMode === 'full' && !canViewCost) {
      throw new ForbiddenException('Không có quyền xem giá vốn nên không thể in đủ cột giá.');
    }
    const withBooking = await this.canSeeBooking(req?.user);
    const { priceMode: _mode, ...filter } = params;
    const result = await this.service.findPrintSet(filter, { withBooking });
    return params.priceMode === 'full' && canViewCost ? result : stripCostPrice(result);
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get('summary')
  async getSummary(
    @Query('include_inactive') includeInactive?: string,
    @Query('q') q?: string,
    @Query('category_id') categoryId?: string,
    @Query('kind') kind?: string,
    @Query('roots_only') rootsOnly?: string,
    @Query('mode') mode?: string,
    @Query('duplicates') duplicates?: string,
    @Query('threshold') threshold?: string,
    @Query('same_category_only') sameCategoryOnly?: string,
  ) {
    const params = parseProductSummaryQuery(
      {
        q,
        category_id: categoryId,
        kind,
        roots_only: rootsOnly,
        mode,
        duplicates,
        threshold,
        same_category_only: sameCategoryOnly,
      },
      parseIncludeInactive(includeInactive),
    );
    return this.service.getSummary(params);
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get('similar')
  async getSimilar(
    @Req() req?: any,
    @Query('name') name?: string,
    @Query('exclude_id') excludeId?: string,
    @Query('threshold') threshold?: string,
    @Query('same_category_only') sameCategoryOnly?: string,
    @Query('category_id') categoryId?: string,
    @Query('limit') limit?: string,
    @Query('include_inactive') includeInactive?: string,
    @Query('page') page?: string,
  ) {
    const params = parseProductSimilarQuery(
      {
        name,
        exclude_id: excludeId,
        threshold,
        same_category_only: sameCategoryOnly,
        category_id: categoryId,
        limit,
        page,
      },
      parseIncludeInactive(includeInactive),
    );
    const result = await this.service.findSimilar(params);
    const canViewCost = await this.canViewCost(req);
    return this.sanitizeBooking(req, canViewCost ? result : stripCostPrice(result));
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get(':id/variants')
  async getVariants(
    @Param('id') id: string,
    @Req() req?: any,
    @Query('include_inactive') includeInactive?: string,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('lite') lite?: string,
    @Query('compact') compact?: string,
    @Query('limit') limit?: string,
  ) {
    const params = parseProductChildQuery(
      id,
      { page, page_size: pageSize, q, sort, lite, compact, limit },
      parseIncludeInactive(includeInactive),
    );
    const result = await this.service.findVariants(params);
    const canViewCost = await this.canViewCost(req);
    return this.sanitizeBooking(req, canViewCost ? result : stripCostPrice(result));
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get(':id/descendants')
  async getDescendants(
    @Param('id') id: string,
    @Req() req?: any,
    @Query('include_inactive') includeInactive?: string,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('lite') lite?: string,
    @Query('compact') compact?: string,
    @Query('limit') limit?: string,
  ) {
    const params = parseProductChildQuery(
      id,
      { page, page_size: pageSize, q, sort, lite, compact, limit },
      parseIncludeInactive(includeInactive),
    );
    const canViewCost = await this.canViewCost(req);
    const result = await this.service.findDescendants(params, { canViewCost });
    return this.sanitizeBooking(req, canViewCost ? result : stripCostPrice(result));
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get(':id')
  async findOne(@Param('id') id: number, @Req() req?: any) {
    const product = await this.service.findOne(Number(id));
    if (!product) return product;
    const canViewCost = await this.permCacheService.canViewCostPrice(req?.user, [
      'PRODUCT',
      'PURCHASE',
      'PRODUCTION',
      'SALES',
      'INVENTORY',
      'FINANCE',
    ]);
    if (!canViewCost) {
      return this.sanitizeBooking(req, stripCostPrice(product));
    }
    return this.sanitizeBooking(req, product);
  }

  @Perm('PRODUCT', 'create')
  @Post()
  @RequirePermission('PRODUCT', 'can_create')
  async create(@Body() b: any, @Req() req?: any) {
    const canViewCost = await this.permCacheService.canViewCostPrice(req?.user, [
      'PRODUCT',
      'PURCHASE',
      'PRODUCTION',
      'SALES',
      'INVENTORY',
      'FINANCE',
    ]);
    if (!canViewCost && b) {
      delete b.cost_price;
      delete b.profit_margin;
    }
    return this.service.create(b);
  }

  @Perm('PRODUCT', 'update')
  @Put(':id')
  @RequirePermission('PRODUCT', 'can_update')
  async update(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    const canViewCost = await this.permCacheService.canViewCostPrice(req?.user, [
      'PRODUCT',
      'PURCHASE',
      'PRODUCTION',
      'SALES',
      'INVENTORY',
      'FINANCE',
    ]);
    if (!canViewCost && b) {
      delete b.cost_price;
      delete b.profit_margin;
    }
    // DEL-SOFT: trạng thái hoạt động đổi qua setActive để ghi nhật ký người thao tác
    const nextActive = typeof b?.is_active === 'boolean' ? b.is_active : undefined;
    const updated = await this.service.update(id, stripCatalogActiveFlag(b));
    if (nextActive === undefined || !updated || updated.is_active === nextActive) return updated;
    await this.service.setActive(Number(id), nextActive, catalogActorFromRequest(req), catalogReasonFrom(b));
    return { ...updated, is_active: nextActive };
  }

  @Perm('PRODUCT', 'delete') @Delete(':id') @RequirePermission('PRODUCT', 'can_delete') remove(@Param('id') id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return this.service.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }

  @Perm('PRODUCT', 'update') @Post(':id/deactivate') @RequirePermission('PRODUCT', 'can_update')
  deactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.service.setActive(id, false, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @Perm('PRODUCT', 'update') @Post(':id/reactivate') @RequirePermission('PRODUCT', 'can_update')
  reactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.service.setActive(id, true, catalogActorFromRequest(req), catalogReasonFrom(b));
  }


  @Perm('PRODUCT', 'create')
  @Post('create-variant')
  async createVariant(@Body() createVariantDto: CreateVariantDto) {
    return this.service.createVariant(createVariantDto);
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['PURCHASE', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PRODUCTION', 'view'],
    ['PURCHASE', 'view'],
  )
  @Get(':id/routings') getRoutings(@Param('id') id: number) { return this.service.getRoutings(id); }
  @Perm('PRODUCT', 'update')
  @Post(':id/routings') saveRoutings(@Param('id') id: number, @Body() b: any) { return this.service.saveRoutings(id, b); }

  @Perm('PRODUCT', 'view')
  @Get(':id/logistics') getLogistics(@Param('id') id: number) { return this.service.getLogistics(id); }
  @Perm('PRODUCT', 'update')
  @Post(':id/logistics') saveLogistics(@Param('id') id: number, @Body() b: any) { return this.service.saveLogistics(id, b); }

  // --- API PATTERN ---
  @Perm('PRODUCT', 'view')
  @Get(':id/pattern') getPattern(@Param('id') id: number) { return this.service.getPattern(id); }
  @Perm('PRODUCT', 'update')
  @Post(':id/pattern') savePattern(@Param('id') id: number, @Body() b: any) { return this.service.savePattern(id, b); }

  // --- API WEBSITE CONFIG ---
  @Perm('PRODUCT', 'view')
  @RequiresPackage(PackageKey.WEBSITE)
  @Get(':id/website-config') getWebsiteConfig(@Param('id') id: number) { return this.service.getWebsiteConfig(Number(id)); }
  @Perm('PRODUCT', 'update')
  @RequiresPackage(PackageKey.WEBSITE)
  @Post(':id/website-config') saveWebsiteConfig(@Param('id') id: number, @Body() b: any) { return this.service.saveWebsiteConfig(Number(id), b); }
  // --------------------------

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get(':sku/boms')
  async getBoms(@Param('sku') sku: string, @Req() req?: any) {
    const boms = await this.service.getBomByProductSku(sku);
    const canViewCost = await this.permCacheService.canViewCostPrice(req?.user, [
      'PRODUCT',
      'PURCHASE',
      'PRODUCTION',
      'SALES',
      'INVENTORY',
      'FINANCE',
    ]);
    if (!canViewCost) {
      return stripCostPrice(boms);
    }
    return boms;
  }
  @Perm('PRODUCT', 'update')
  @Post(':id/boms') saveBoms(@Param('id') id: number, @Body() b: any) { return this.service.saveBoms(Number(id), b); }

  @Perm('PRODUCT', 'create')
  @Post(':id/sync-variants') syncVariants(@Param('id') id: number) { return this.service.syncToVariants(id); }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['SALES', 'view'],
    ['INVENTORY', 'view'],
  )
  @Get('combo/:sku')
  async getCombo(@Param('sku') sku: string, @Req() req?: any) {
    const combo = await this.service.getComboComponents(sku);
    const canViewCost = await this.permCacheService.canViewCostPrice(req?.user, [
      'PRODUCT',
      'PURCHASE',
      'PRODUCTION',
      'SALES',
      'INVENTORY',
      'FINANCE',
    ]);
    if (!canViewCost) {
      return this.sanitizeBooking(req, stripCostPrice(combo));
    }
    return this.sanitizeBooking(req, combo);
  }
  @Perm('PRODUCT', 'create')
  @Post('combo/add') addComboItem(@Body() body: any) { return this.service.addComponent(body.parentSku, body.childSku, Number(body.qty)); }
  @Perm('PRODUCT', 'delete')
  @Delete('combo/item/:id') removeComboItem(@Param('id') id: number) { return this.service.removeComponent(id); }

  @Perm('PRODUCT', 'create')
  @Post(':id/components')
  saveComponents(@Param('id') id: number, @Body() items: any[]) {
    return this.service.saveComponents(id, items);
  }

  @Perm('PRODUCT', 'create')
  @Post('copy-bom')
  async copyBom(@Body() body: any) {
    return this.service.copyBom(body.sourceSku, body.targetSku);
  }

  @Perm('PRODUCT', 'create')
  @Post('copy-routings')
  async copyRoutings(@Body() body: any) {
    return this.service.copyRoutings(body.sourceSku, body.targetSku);
  }

  @Perm('PRODUCT', 'create')
  @Post('copy-logistics')
  async copyLogistics(@Body() body: any) {
    return this.service.copyLogistics(body.sourceSku, body.targetSku);
  }

  @Perm('PRODUCT', 'create')
  @Post('copy-semi-finished')
  async copySemiFinished(@Body() body: any) {
    return this.service.copySemiFinished(body.sourceSku, body.targetSku);
  }

  @RequireAnyPermission(
    ['PRODUCT', 'can_view'],
    ['PRODUCTION', 'can_view'],
  )
  @AnyPerm(
    ['PRODUCT', 'view'],
    ['PRODUCTION', 'view'],
  )
  @Get('calculate-cost/:sku') calculateCost(@Param('sku') sku: string) { return this.service.calculateCostPrice(sku, false); }

  @Perm('PRODUCT', 'update')
  @Post('calculate-cost/:sku')
  @RequirePermission('PRODUCT', 'can_update')
  async saveCalculatedCost(@Param('sku') sku: string, @Req() req: any) {
    if (!await this.permCacheService.canViewCostPrice(req.user, ['PRODUCT', 'PRODUCTION', 'FINANCE'])) {
      throw new ForbiddenException('Bạn không có quyền xem giá vốn');
    }
    return this.service.calculateCostPrice(sku);
  }

  @Perm('PRODUCT', 'update')
  @Post('calculate-all-costs')
  @RequirePermission('PRODUCT', 'can_update')
  async calculateAllCosts(@Req() req: any) {
    if (!await this.permCacheService.canViewCostPrice(req.user, ['PRODUCT', 'PRODUCTION', 'FINANCE'])) {
      throw new ForbiddenException('Bạn không có quyền xem giá vốn');
    }
    return this.service.calculateAllCosts();
  }

  @Perm('PRODUCT', 'view')
  @Get(':id/sales-history')
  @RequirePermission('PRODUCT', 'can_view')
  getSalesHistory(@Param('id') id: number) {
    return this.service.getSalesHistory(Number(id));
  }
}
