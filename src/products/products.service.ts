import { PayloadTooLargeException, Injectable, ForbiddenException, NotFoundException, Inject, Optional, forwardRef, BadRequestException, ConflictException, OnModuleInit } from '@nestjs/common';
import { withNormalizedMinStock } from '../common/utils/min-stock.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DeepPartial, In, SelectQueryBuilder } from 'typeorm';
import { Product } from './product.entity';
import { BOM } from '../bom/bom.entity';
import { ProductComponent } from './product-component.entity';
import { ProductRouting } from './product-routing.entity';
import { ProductLogistics } from './product-logistics.entity';
import { ProductPattern } from './product-pattern.entity';
import { ProductPackingSpec } from './entities/product-packing-spec.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { SupplierMaterial } from '../suppliers/supplier-material.entity';
import { CategoriesService } from '../categories/categories.service';
import { Category } from '../categories/category.entity';
import { CreateVariantDto } from './dto/create-variant.dto';
import {
  ProductChildQueryParams,
  ProductFilterParams,
  ProductPageMode,
  ProductPageParams,
  ProductSimilarQueryParams,
  escapeLike,
} from './products-page.util';
import {
  HierarchyProductInput,
  ProductHierarchyResult,
  buildProductHierarchy,
  iterateDescendants,
  getVariantBaseSku,
  matchesHierarchySearch,
  matchesProductSearchText,
} from './product-hierarchy.util';
import {
  DuplicateDetectionResult,
  DuplicateMatch,
  findDuplicateProductGroupsAsync,
  findSimilarProducts,
} from './string-similarity.util';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../common/tenancy/tenant-context';
import { CatalogActor, removeCatalogRecord, setCatalogActive } from '../common/utils/catalog-delete.util';
import { WEBSITE_SERVICE, WebsiteProductConfigBridge } from '../common/extension-points';
import { INTERNAL_PRODUCTION_CUSTOMER_NAME, excludeInternalProductionSql } from '../sales/internal-production-order';
import { attachAvailableStockToProducts, stripBookingFields } from './booking-visibility.helper';

/** Giới hạn an toàn bản in: cả tập nằm trong RAM server và được FE dựng thành một trang HTML; 20.000 dòng đủ cho kho thực tế. */
export const PRODUCT_PRINT_MAX_ROWS = 20000;
function toPrintRow(product: any) {
    const { id, sku, name, cost_price, base_price, quantity_in_stock, booking_stock, approved_booking_stock, display_booking_stock, display_approved_booking_stock, image_url } = product;
    const row: Record<string, unknown> = { id, sku, name, cost_price, base_price, quantity_in_stock, booking_stock, approved_booking_stock, display_booking_stock, display_approved_booking_stock, image_url };
    // Trường booking đã bị gỡ (thiếu quyền) thì không trả khoá rỗng.
    for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k];
    return row;
}

@Injectable()
export class ProductsService implements OnModuleInit {
    constructor(
        @InjectRepository(Product) private productRepo: Repository<Product>,
        @InjectRepository(BOM) private bomRepo: Repository<BOM>,
        @InjectRepository(ProductComponent) private componentRepo: Repository<ProductComponent>,
        @InjectRepository(ProductRouting) private routingRepo: Repository<ProductRouting>,
        @InjectRepository(ProductLogistics) private logisticRepo: Repository<ProductLogistics>,
        @InjectRepository(ProductPattern) private patternRepo: Repository<ProductPattern>,
        @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
        @InjectRepository(SupplierMaterial) private priceRepo: Repository<SupplierMaterial>,
        @InjectRepository(ProductPackingSpec) private packingSpecRepo: Repository<ProductPackingSpec>,
        @Inject(forwardRef(() => CategoriesService)) private categoriesService: CategoriesService,
        @Optional() @Inject(WEBSITE_SERVICE) private websiteService?: WebsiteProductConfigBridge,
    ) { }

    async onModuleInit() {
        try {
            await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
                // Auto-create product_packing_specs table in production where synchronize is disabled
                await this.productRepo.manager.query(`
                    CREATE TABLE IF NOT EXISTS product_packing_specs (
                        id SERIAL PRIMARY KEY,
                        category_id INTEGER,
                        product_id INTEGER,
                        category_ids JSONB DEFAULT '[]'::jsonb,
                        product_ids JSONB DEFAULT '[]'::jsonb,
                        name VARCHAR(150) NOT NULL,
                        package_type VARCHAR(50) DEFAULT 'KIEN',
                        quantity_per_package NUMERIC(10, 2) DEFAULT 1,
                        length_cm NUMERIC(10, 2) NOT NULL,
                        width_cm NUMERIC(10, 2) NOT NULL,
                        height_cm NUMERIC(10, 2) NOT NULL,
                        weight_gram NUMERIC(10, 2) DEFAULT 0,
                        volumetric_weight_gram NUMERIC(10, 2) DEFAULT 0,
                        note TEXT,
                        is_default BOOLEAN DEFAULT false,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    );
                `);

                // Ensure category_ids and product_ids exist if table was already created
                await this.productRepo.manager.query(`
                    ALTER TABLE product_packing_specs ADD COLUMN IF NOT EXISTS category_ids JSONB DEFAULT '[]'::jsonb;
                    ALTER TABLE product_packing_specs ADD COLUMN IF NOT EXISTS product_ids JSONB DEFAULT '[]'::jsonb;
                    
                    UPDATE product_packing_specs 
                    SET category_ids = json_build_array(category_id) 
                    WHERE category_id IS NOT NULL AND (category_ids IS NULL OR category_ids = '[]'::jsonb);

                    UPDATE product_packing_specs 
                    SET product_ids = json_build_array(product_id) 
                    WHERE product_id IS NOT NULL AND (product_ids IS NULL OR product_ids = '[]'::jsonb);
                `);

                // Also ensure dimensions and packing spec columns exist on sales_deliveries in production if table exists
                const [tableCheck] = await this.productRepo.manager.query(`
                    SELECT to_regclass('sales_deliveries') AS reg_deliveries, to_regclass('product_components') AS reg_components;
                `);
                if (tableCheck?.reg_deliveries) {
                    await this.productRepo.manager.query(`
                        ALTER TABLE sales_deliveries ADD COLUMN IF NOT EXISTS package_length NUMERIC(10, 2);
                        ALTER TABLE sales_deliveries ADD COLUMN IF NOT EXISTS package_width NUMERIC(10, 2);
                        ALTER TABLE sales_deliveries ADD COLUMN IF NOT EXISTS package_height NUMERIC(10, 2);
                        ALTER TABLE sales_deliveries ADD COLUMN IF NOT EXISTS package_count INTEGER DEFAULT 1;
                        ALTER TABLE sales_deliveries ADD COLUMN IF NOT EXISTS packing_spec_name VARCHAR(150);
                        ALTER TABLE sales_deliveries ADD COLUMN IF NOT EXISTS delivery_notice TEXT;
                    `);
                }
                if (tableCheck?.reg_components) {
                    await this.productRepo.manager.query(`
                        ALTER TABLE product_components ADD COLUMN IF NOT EXISTS include_in_cost BOOLEAN DEFAULT false;
                    `);
                }
            });
        } catch (e) {
            console.error('[ProductsService] Error initializing product_packing_specs table or delivery columns:', e);
        }
    }

    private static readonly DUPLICATE_CACHE_TTL_MS = 5 * 60 * 1000;
    private static readonly DUPLICATE_CACHE_MAX_ENTRIES = 50;

    private readonly duplicateCache = new Map<string, { value: DuplicateDetectionResult<any>; expiresAt: number }>();
    private readonly duplicateInFlight = new Map<string, Promise<DuplicateDetectionResult<any>>>();
    private readonly hierarchyCache = new Map<string, { value: ProductHierarchyResult<HierarchyProductInput>; expiresAt: number }>();
    private readonly writeEpochBySchema = new Map<string, number>();

    private static readonly FULL_PRODUCT_SELECT: (keyof Product)[] = [
        'id', 'sku', 'name', 'category_id', 'product_type', 'attributes',
        'cost_price', 'base_price', 'quantity_in_stock', 'booking_stock',
        'approved_booking_stock', 'profit_margin', 'is_active', 'is_flagged',
        'unit', 'customer_description', 'processing_description', 'vat_description',
        'image_url', 'show_on_website', 'contact_for_price', 'website_price',
        'website_sale_price', 'website_order', 'website_display_name', 'tags', 'min_stock',
    ];

    private getSchemaKey(): string {
        return TenantContext.getStore()?.schema ?? 'public';
    }

    invalidateDuplicateCache(): void {
        const schema = this.getSchemaKey();
        this.writeEpochBySchema.set(schema, (this.writeEpochBySchema.get(schema) ?? 0) + 1);
        const prefix = `${schema}|`;
        for (const key of this.duplicateCache.keys()) {
            if (key.startsWith(prefix)) this.duplicateCache.delete(key);
        }
        for (const key of this.hierarchyCache.keys()) {
            if (key.startsWith(prefix)) this.hierarchyCache.delete(key);
        }
    }

    private setBoundedCache<V>(cache: Map<string, { value: V; expiresAt: number }>, key: string, value: V): void {
        const now = Date.now();
        if (cache.size >= ProductsService.DUPLICATE_CACHE_MAX_ENTRIES) {
            for (const [k, entry] of cache.entries()) {
                if (now > entry.expiresAt) cache.delete(k);
            }
        }
        while (cache.size >= ProductsService.DUPLICATE_CACHE_MAX_ENTRIES) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey === undefined) break;
            cache.delete(oldestKey);
        }
        cache.set(key, { value, expiresAt: now + ProductsService.DUPLICATE_CACHE_TTL_MS });
    }

    private async getCatalogVersion(): Promise<string> {
        const schema = this.getSchemaKey();
        const epoch = () => this.writeEpochBySchema.get(schema) ?? 0;
        if (typeof this.productRepo?.createQueryBuilder === 'function') {
            try {
                const qb: any = this.productRepo.createQueryBuilder('p');
                if (
                    qb &&
                    typeof qb.select === 'function' &&
                    typeof qb.addSelect === 'function' &&
                    typeof qb.getRawOne === 'function'
                ) {
                    const row = await qb
                        .select('COUNT(p.id)', 'cnt')
                        .addSelect('MAX(p.updated_at)', 'max_updated')
                        .getRawOne();
                    const cnt = row?.cnt !== undefined ? String(row.cnt) : '0';
                    const rawMax = row?.max_updated;
                    const maxStr = rawMax instanceof Date ? rawMax.toISOString() : (rawMax ? String(rawMax) : '');
                    return `${cnt}:${maxStr}:e${epoch()}`;
                }
            } catch {
                // Unit test mocks without aggregate select fall back to write epoch
            }
        }
        return `e${epoch()}`;
    }

    private async loadFullProductsByIds(ids: number[]): Promise<Product[]> {
        if (ids.length === 0) return [];
        const rows: Product[] = [];
        const batchSize = 1000;
        for (let offset = 0; offset < ids.length; offset += batchSize) {
            const batch = await this.productRepo.find({
                where: { id: In(ids.slice(offset, offset + batchSize)) },
                select: ProductsService.FULL_PRODUCT_SELECT,
                relations: ['category_link'],
            });
            rows.push(...batch);
        }
        const byId = new Map(rows.map(r => [Number(r.id), r]));
        const items = ids.map(id => byId.get(id)).filter((r): r is Product => !!r);
        await this.populateComboAndAvailableStock(items);
        return items;
    }

    private compareHierarchyField(
        a: Pick<HierarchyProductInput, 'id' | 'name' | 'sku'>,
        b: Pick<HierarchyProductInput, 'id' | 'name' | 'sku'>,
        sortField: 'name' | 'sku' | 'id',
        sortDir: 'ASC' | 'DESC',
    ): number {
        const dir = sortDir === 'ASC' ? 1 : -1;
        if (sortField === 'id') {
            return (Number(a.id) - Number(b.id)) * dir;
        }
        const cmp = String(a[sortField] || '').localeCompare(String(b[sortField] || '')) * dir;
        return cmp !== 0 ? cmp : Number(b.id) - Number(a.id);
    }

    private async loadHierarchyRows(params: ProductPageParams | ProductChildQueryParams): Promise<HierarchyProductInput[]> {
        const { activeOnly, q, sortField } = params;
        const select: (keyof Product)[] = ['id', 'sku', 'product_type', 'is_active'];
        if (q.trim() || sortField === 'name') select.push('name');
        if (q.trim()) select.push('attributes');
        if ('categoryId' in params && params.categoryId !== undefined) select.push('category_id');
        return this.productRepo.find({
            ...(activeOnly ? { where: { is_active: true } } : {}),
            select,
            order: { id: 'DESC' },
        });
    }

    /** Đủ cột cho mọi kiểu truy vấn trang — dùng cho cây dựng sẵn trong cache. */
    private async loadHierarchyRowsFull(activeOnly: boolean): Promise<HierarchyProductInput[]> {
        return this.productRepo.find({
            ...(activeOnly ? { where: { is_active: true } } : {}),
            select: ['id', 'sku', 'name', 'category_id', 'product_type', 'attributes', 'is_active'],
            order: { id: 'DESC' },
        });
    }

    private async loadDuplicateCandidateRows(activeOnly: boolean): Promise<any[]> {
        return this.productRepo.find({
            ...(activeOnly ? { where: { is_active: true } } : {}),
            select: ['id', 'sku', 'name', 'category_id', 'product_type', 'is_active', 'is_flagged'],
            order: { id: 'DESC' },
        });
    }

    private async getHierarchyCached(
        activeOnly: boolean,
        version?: string,
    ): Promise<ProductHierarchyResult<HierarchyProductInput>> {
        const v = version ?? await this.getCatalogVersion();
        const key = `${this.getSchemaKey()}|h|v=${v}|active=${activeOnly ? 1 : 0}`;
        const cached = this.hierarchyCache.get(key);
        if (cached) {
            if (Date.now() <= cached.expiresAt) return cached.value;
            this.hierarchyCache.delete(key);
        }
        const rows = await this.loadHierarchyRowsFull(activeOnly);
        const result = buildProductHierarchy(rows);
        if (v === await this.getCatalogVersion()) {
            this.setBoundedCache(this.hierarchyCache, key, result);
        }
        return result;
    }

    private filterRowsByMode<T extends { product_type?: string | null; is_flagged?: boolean }>(
        rows: T[],
        mode: ProductPageMode,
    ): T[] {
        if (mode === 'MAIN') return rows.filter((r) => r.product_type !== 'SEMI_FINISHED');
        if (mode === 'SEMI') return rows.filter((r) => r.product_type === 'SEMI_FINISHED');
        if (mode === 'FLAGGED') return rows.filter((r) => r.is_flagged === true);
        return rows;
    }

    private async getDuplicateDetectionCached(
        params: { activeOnly: boolean; mode: ProductPageMode; threshold: number; sameCategoryOnly: boolean },
        version?: string,
    ): Promise<DuplicateDetectionResult<any>> {
        const v = version ?? await this.getCatalogVersion();
        const key = `${this.getSchemaKey()}|d|v=${v}|active=${params.activeOnly ? 1 : 0}|mode=${params.mode}|th=${params.threshold}|cat=${params.sameCategoryOnly ? 1 : 0}`;
        const cached = this.duplicateCache.get(key);
        if (cached) {
            if (Date.now() <= cached.expiresAt) return cached.value;
            this.duplicateCache.delete(key);
        }

        // Gom các lần gọi đồng thời cùng khoá: chỉ tính một lần.
        const inFlight = this.duplicateInFlight.get(key);
        if (inFlight) return inFlight;
        const promise = this.computeDuplicateDetection(key, params, v);
        this.duplicateInFlight.set(key, promise);
        try {
            return await promise;
        } finally {
            this.duplicateInFlight.delete(key);
        }
    }

    private async computeDuplicateDetection(
        key: string,
        params: { activeOnly: boolean; mode: ProductPageMode; threshold: number; sameCategoryOnly: boolean },
        v: string,
    ): Promise<DuplicateDetectionResult<any>> {
        let candidates: any[];
        if (params.mode === 'ROOT') {
            const hierarchy = await this.getHierarchyCached(params.activeOnly, v);
            candidates = hierarchy.rootProducts;
        } else {
            const rows = await this.loadDuplicateCandidateRows(params.activeOnly);
            candidates = this.filterRowsByMode(rows, params.mode);
        }

        const raw = await findDuplicateProductGroupsAsync(candidates, {
            threshold: params.threshold,
            sameCategoryOnly: params.sameCategoryOnly,
        });

        const toSafeMatchProduct = (p: any) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            category_id: p.category_id,
            product_type: p.product_type,
            is_active: p.is_active,
            is_flagged: p.is_flagged,
        });

        const sanitizedItems = raw.duplicateProducts.map((item) => ({
            ...item,
            duplicateMatches: (item.duplicateMatches || []).map((m) => ({
                product: toSafeMatchProduct(m.product),
                similarity: m.similarity,
            })),
        }));

        const itemById = new Map(sanitizedItems.map((it) => [it.id, it]));
        const sanitizedResult: DuplicateDetectionResult<any> = {
            duplicateProducts: sanitizedItems,
            groups: raw.groups.map((g) => ({
                ...g,
                items: g.items.map((it) => itemById.get(it.id) || it),
            })),
            totalDuplicates: raw.totalDuplicates,
            totalGroups: raw.totalGroups,
        };

        if (v === await this.getCatalogVersion()) {
            this.setBoundedCache(this.duplicateCache, key, sanitizedResult);
        }
        return sanitizedResult;
    }

    async findAll(options?: { activeOnly?: boolean; lite?: boolean }) {
        if (options?.lite) {
            return this.productRepo.find({
                // DEL-SOFT: API danh sách mặc định ẩn sản phẩm ngừng sử dụng (gọi nội bộ giữ nguyên toàn bộ)
                ...(options?.activeOnly ? { where: { is_active: true } } : {}),
                // Không chọn cột 'category' cũ: bản đủ cũng không trả cột này (giữ nguyên kết quả lọc phía FE).
                select: ['id', 'sku', 'name', 'category_id', 'product_type', 'unit', 'image_url', 'base_price', 'is_active', 'min_stock'],
                order: { id: 'DESC' },
            });
        }

        const products = await this.productRepo.find({
            // DEL-SOFT: API danh sách mặc định ẩn sản phẩm ngừng sử dụng (gọi nội bộ giữ nguyên toàn bộ)
            ...(options?.activeOnly ? { where: { is_active: true } } : {}),
            select: ProductsService.FULL_PRODUCT_SELECT,
            order: { id: 'DESC' },
            relations: ['category_link']
        });

        // For COMBO products, fetch and attach component info and available_stock
        await this.populateComboAndAvailableStock(products);
        return products;
    }

    /**
     * Phân trang tuỳ chọn (PAGING-PR3 / PR5 / PR6): chọn ID đã lọc+sắp xếp+LIMIT, rồi nạp đúng bản đủ
     * như findAll() cho các ID đó và tính combo theo lô. total tính trước LIMIT.
     */
    /**
     * Booking theo tháng cho các ứng viên khi sort hoặc chỉ các ID trang khi hiển thị:
     * TEMPORARY+CONFIRMED, bỏ đơn huỷ, lọc delivery_date theo tháng; combo cộng dồn xuống thành phần
     * (qty * quantity), bản thân combo không có số. Dùng làm subquery để vừa sort vừa lấy giá trị theo lô.
     */
    private static bookingMonthSql(pageOnly: boolean) {
        return `(
        SELECT x.pid, SUM(x.q) AS booked, SUM(CASE WHEN x.st = 'CONFIRMED' THEN x.q ELSE 0 END) AS approved
        FROM (
            SELECT i.product_id AS pid, i.booked_quantity AS q, i.booking_status AS st
            FROM sales_order_items i
            JOIN sales_orders o ON o.id = i.order_id
            JOIN products p ON p.id = i.product_id
            WHERE i.booking_status IN ('TEMPORARY', 'CONFIRMED') AND o.status IS DISTINCT FROM 'CANCELLED'
              AND o.delivery_date >= (:bkMonth || '-01')::date AND o.delivery_date < ((:bkMonth || '-01')::date + interval '1 month')
              AND p.product_type IS DISTINCT FROM 'COMBO'
              ${pageOnly ? 'AND i.product_id IN (:...ids)' : ''}
            UNION ALL
            SELECT c.child_product_id AS pid, i.booked_quantity * c.quantity AS q, i.booking_status AS st
            FROM sales_order_items i
            JOIN sales_orders o ON o.id = i.order_id
            JOIN products p ON p.id = i.product_id AND p.product_type = 'COMBO'
            JOIN product_components c ON c.parent_product_id = i.product_id
            WHERE i.booking_status IN ('TEMPORARY', 'CONFIRMED') AND o.status IS DISTINCT FROM 'CANCELLED'
              AND o.delivery_date >= (:bkMonth || '-01')::date AND o.delivery_date < ((:bkMonth || '-01')::date + interval '1 month')
              ${pageOnly ? 'AND c.child_product_id IN (:...ids)' : ''}
        ) x GROUP BY x.pid
    )`;
    }

    /** Bộ lọc chung cho ?page= và in toàn tập (không gồm duplicates/ROOT). */
    private buildPageFilter(
        params: Pick<ProductPageParams, 'activeOnly' | 'categoryId' | 'categoryIds' | 'kind' | 'q' | 'mode'>,
        repo: Repository<Product> = this.productRepo,
    ) {
        const qb = repo.createQueryBuilder('p');
        if (params.activeOnly) qb.andWhere('p.is_active = true');
        if (params.mode === 'MAIN') qb.andWhere(`p.product_type IS DISTINCT FROM 'SEMI_FINISHED'`);
        else if (params.mode === 'SEMI') qb.andWhere(`p.product_type = 'SEMI_FINISHED'`);
        else if (params.mode === 'FLAGGED') qb.andWhere('p.is_flagged = true');
        if (params.categoryIds?.length) qb.andWhere('p.category_id IN (:...categoryIds)', { categoryIds: params.categoryIds });
        else if (params.categoryId !== undefined) qb.andWhere('p.category_id = :categoryId', { categoryId: params.categoryId });
        if (params.kind === 'COMBO') qb.andWhere(`p.product_type = 'COMBO'`);
        else if (params.kind === 'STANDARD') qb.andWhere(`p.product_type IS DISTINCT FROM 'COMBO'`);
        if (params.q !== '') {
            const pattern = `%${escapeLike(params.q.toLowerCase())}%`;
            qb.andWhere(`(LOWER(p.name) LIKE :q ESCAPE '\\' OR LOWER(p.sku) LIKE :q ESCAPE '\\')`, { q: pattern });
        }
        return qb;
    }

    /** Chọn id theo đúng thứ tự của trang (kể cả sort booking theo tháng). */
    private orderedPageIds(
        qb: SelectQueryBuilder<Product>,
        params: Pick<ProductPageParams, 'sortField' | 'sortDir' | 'month'>,
    ) {
        const computedSort = params.sortField === 'booking' || params.sortField === 'approved_booking';
        qb.select('p.id', 'id');
        if (computedSort) {
            let expr: string;
            if (params.month) {
                qb.leftJoin(ProductsService.bookingMonthSql(false), 'bk', 'bk.pid = p.id').setParameter('bkMonth', params.month);
                expr = `COALESCE(bk.${params.sortField === 'booking' ? 'booked' : 'approved'}, 0)`;
            } else {
                // Khớp populateComboDescriptions, kể cả định mức 0 và combo rỗng.
                const col = params.sortField === 'booking' ? 'booking_stock' : 'approved_booking_stock';
                expr = `CASE WHEN p.product_type = 'COMBO' THEN COALESCE((
                    SELECT MIN(FLOOR(COALESCE(child.${col}, 0)::double precision / COALESCE(NULLIF(c.quantity, 0), 1)::double precision))
                    FROM product_components c
                    LEFT JOIN products child ON child.id = c.child_product_id
                    WHERE c.parent_product_id = p.id
                ), 0) ELSE COALESCE(p.${col}, 0) END`;
            }
            qb.orderBy(expr, params.sortDir).addOrderBy('p.id', 'DESC');
        } else {
            qb.orderBy(`p.${params.sortField}`, params.sortDir);
            if (params.sortField !== 'id') qb.addOrderBy('p.id', 'DESC');
        }
        return qb;
    }

    /**
     * In toàn tập (PAGING-PR7): cùng bộ lọc/sort với findPage, không phân trang. Chọn toàn bộ id
     * (đã sắp xếp) bằng MỘT truy vấn trong giao dịch REPEATABLE READ, rồi nạp dữ liệu theo lô 500.
     * Vượt maxRows thì ném 413 trước khi nạp dữ liệu. Booking theo quyền như findPage.
     */
    async findPrintSet(
        params: Omit<ProductPageParams, 'page' | 'pageSize'>,
        opts: { withBooking?: boolean } = {},
        maxRows = PRODUCT_PRINT_MAX_ROWS,
    ) {
        const withBooking = !!opts.withBooking;
        const computedSort = params.sortField === 'booking' || params.sortField === 'approved_booking';
        if (computedSort && !withBooking) {
            throw new ForbiddenException('Cần gói Sản xuất và quyền PRODUCTION:view để sắp xếp theo booking.');
        }
        if (params.duplicates || params.rootsOnly || params.mode === 'ROOT') {
            throw new BadRequestException('In toàn tập chưa hỗ trợ chế độ nhóm trùng hoặc cây gốc.');
        }
        // TypeORM binds both repositories to the transaction's QueryRunner.
        return this.productRepo.manager.transaction('REPEATABLE READ', async manager => {
            const products = manager.getRepository(Product);
            const components = manager.getRepository(ProductComponent);
            const qb = this.orderedPageIds(this.buildPageFilter(params, products), params);
            const idRows = await qb.limit(maxRows + 1).getRawMany<{ id: number }>();
            if (idRows.length > maxRows) {
                throw new PayloadTooLargeException(`Có hơn ${maxRows} sản phẩm khớp bộ lọc; hãy lọc thu hẹp trước khi in.`);
            }
            const ids = idRows.map(r => Number(r.id));
            const items: ReturnType<typeof toPrintRow>[] = [];
            for (let i = 0; i < ids.length; i += 500) {
                const chunk = ids.slice(i, i + 500);
                const rows = await products.find({
                    where: { id: In(chunk) },
                    select: ['id', 'sku', 'name', 'product_type', 'cost_price', 'base_price', 'quantity_in_stock', 'booking_stock', 'approved_booking_stock', 'image_url'],
                });
                const byId = new Map(rows.map(r => [Number(r.id), r]));
                const ordered = chunk.map(id => byId.get(id)).filter((r): r is Product => !!r);
                const componentsByProduct = await this.populateComboDescriptionsInternal(ordered, components);
                await this.applyBookingVisibility(ordered, withBooking, params.month, products, componentsByProduct, components);
                items.push(...ordered.map(toPrintRow));
            }
            return { items, total: items.length };
        });
    }

    async findPage(
        params: ProductPageParams,
        opts: { withBooking?: boolean; canViewCost?: boolean } = {},
    ): Promise<{ items: any[]; total: number }> {
        const withBooking = !!opts.withBooking;
        const computedSort = params.sortField === 'booking' || params.sortField === 'approved_booking';
        if (computedSort && !withBooking) {
            throw new ForbiddenException('Cần gói Sản xuất và quyền PRODUCTION:view để sắp xếp theo booking.');
        }
        const jsSortOnly = params.sortField === 'name' || params.sortField === 'sku' || params.sortField === 'id';
        if ((params.duplicates || params.rootsOnly || params.mode === 'ROOT') && params.categoryIds?.length) {
            throw new BadRequestException('category_ids chỉ dùng cho danh sách thường, không cho nhóm trùng/cây gốc.');
        }
        if (params.duplicates) {
            if (!jsSortOnly) throw new BadRequestException('duplicates chỉ sắp xếp theo name|sku|id.');
            const result = await this.findDuplicatesPage(params, opts);
            await this.applyBookingVisibility(result.items, withBooking, params.month);
            return result;
        }
        if (params.rootsOnly || params.mode === 'ROOT') {
            if (!jsSortOnly) throw new BadRequestException('roots_only chỉ sắp xếp theo name|sku|id.');
            const result = await this.findRootsPage(params, opts);
            await this.applyBookingVisibility(result.items, withBooking, params.month);
            return result;
        }
        const qb = this.buildPageFilter(params);
        const total = await qb.getCount();

        const idRows = await this.orderedPageIds(qb, params)
            .offset((params.page - 1) * params.pageSize)
            .limit(params.pageSize)
            .getRawMany<{ id: number }>();
        const ids = idRows.map(r => Number(r.id));
        if (ids.length === 0) return { items: [], total };

        const items = await this.loadFullProductsByIds(ids);
        await this.applyBookingVisibility(items, withBooking, params.month);
        return { items, total };
    }

    /** Có quyền: gắn số booking hiển thị; thiếu quyền: gắn available_stock (nếu chưa có) rồi bỏ mọi trường booking. */
    private async applyBookingVisibility(
        items: any[],
        withBooking: boolean,
        month?: string,
        repo: Repository<Product> = this.productRepo,
        componentsByProduct?: Map<number, ProductComponent[]>,
        componentRepo: Repository<ProductComponent> = this.componentRepo,
    ) {
        if (items.length === 0) return;
        if (withBooking) {
            await this.attachDisplayBooking(items, items.map(it => Number(it.id)), month, repo);
            return;
        }
        const missingAvail = items.filter((item) => item && item.available_stock === undefined);
        if (missingAvail.length > 0) {
            await this.attachAvailableStock(missingAvail, componentsByProduct, componentRepo);
        }
        for (let i = 0; i < items.length; i++) {
            items[i] = stripBookingFields(items[i]);
        }
    }

    /** Không chọn tháng: số lưu sẵn (như FE cũ). Chọn tháng: số theo lô cho đúng id trang; SP không có booking = 0. */
    private async attachDisplayBooking(
        items: any[],
        ids: number[],
        month?: string,
        repo: Repository<Product> = this.productRepo,
    ) {
        if (!month) {
            for (const it of items) {
                it.display_booking_stock = Number(it.booking_stock) || 0;
                it.display_approved_booking_stock = Number(it.approved_booking_stock) || 0;
            }
            return;
        }
        const rows = await repo.createQueryBuilder('p')
            .select('p.id', 'id')
            .addSelect('bk.booked', 'booked')
            .addSelect('bk.approved', 'approved')
            .innerJoin(ProductsService.bookingMonthSql(true), 'bk', 'bk.pid = p.id')
            .where('p.id IN (:...ids)', { ids })
            .setParameter('bkMonth', month)
            .getRawMany<{ id: number; booked: string; approved: string }>();
        const byId = new Map(rows.map(r => [Number(r.id), r]));
        for (const it of items) {
            const r = byId.get(Number(it.id));
            it.display_booking_stock = Number(r?.booked) || 0;
            it.display_approved_booking_stock = Number(r?.approved) || 0;
        }
    }

    private async readDuplicateSnapshot<T>(read: (version: string) => Promise<T>): Promise<T> {
        const version = await this.getCatalogVersion();
        const result = await read(version);
        const latest = await this.getCatalogVersion();
        // Retry once, then return the last result even under continuous writes.
        return latest === version ? result : read(latest);
    }

    private async findDuplicatesPage(
        params: ProductPageParams,
        options?: { canViewCost?: boolean },
    ): Promise<{ items: any[]; total: number }> {
        return this.readDuplicateSnapshot(version => this.loadDuplicatesPage(version, params, options));
    }

    private async loadDuplicatesPage(
        version: string,
        params: ProductPageParams,
        options?: { canViewCost?: boolean },
    ): Promise<{ items: any[]; total: number }> {
        const dupResult = await this.getDuplicateDetectionCached(params, version);
        const hierarchy = params.mode === 'ROOT'
            ? await this.getHierarchyCached(params.activeOnly, version)
            : undefined;
        const stripCostFromAttributes = options?.canViewCost === false;
        const lowerQ = params.q !== '' ? params.q.toLowerCase() : '';

        const filtered = dupResult.duplicateProducts.filter((item) => {
            if (params.categoryId !== undefined && Number(item.category_id) !== params.categoryId) {
                return false;
            }
            if (params.kind === 'COMBO' && item.product_type !== 'COMBO') {
                return false;
            }
            if (params.kind === 'STANDARD' && item.product_type === 'COMBO') {
                return false;
            }
            if (params.q !== '') {
                if (params.mode === 'ROOT' && hierarchy) {
                    return matchesHierarchySearch(item, iterateDescendants(hierarchy, Number(item.id)), params.q, { stripCostFromAttributes });
                }
                const matchesName = item.name && String(item.name).toLowerCase().includes(lowerQ);
                const matchesSku = item.sku && String(item.sku).toLowerCase().includes(lowerQ);
                return Boolean(matchesName || matchesSku);
            }
            return true;
        });

        const total = filtered.length;
        if (total === 0) return { items: [], total: 0 };

        const ordered = params.hasExplicitSort
            ? [...filtered].sort((a, b) => this.compareHierarchyField(a, b, params.sortField as 'name' | 'sku' | 'id', params.sortDir))
            : filtered;

        const offset = (params.page - 1) * params.pageSize;
        const pageEntries = ordered.slice(offset, offset + params.pageSize);
        if (pageEntries.length === 0) return { items: [], total };

        const metaById = new Map(pageEntries.map((entry) => [Number(entry.id), entry]));
        const fullItems = await this.loadFullProductsByIds(pageEntries.map((e) => Number(e.id)));
        const items = fullItems.map((item) => {
            const meta = metaById.get(Number(item.id));
            const node = hierarchy?.hierarchyMap.get(Number(item.id));
            return {
                ...item,
                ...(params.mode === 'ROOT' ? {
                    hierarchyLevel: node?.level ?? meta?.hierarchyLevel ?? 0,
                    childCount: node?.childCount ?? meta?.childCount ?? 0,
                    totalDescendantCount: node?.totalDescendantCount ?? meta?.totalDescendantCount ?? 0,
                } : {}),
                duplicateGroupId: meta?.duplicateGroupId,
                duplicateGroupLabel: meta?.duplicateGroupLabel,
                duplicateGroupColor: meta?.duplicateGroupColor,
                maxSimilarity: meta?.maxSimilarity,
                duplicateMatches: (meta?.duplicateMatches || []).map((m: DuplicateMatch) => ({
                    product: { ...m.product },
                    similarity: m.similarity,
                })),
            };
        });
        const missing = pageEntries.length - fullItems.length;
        return { items, total: total - missing };
    }

    async getSummary(params: ProductFilterParams): Promise<{
        root_count: number;
        duplicate_count: number;
        group_count: number;
    }> {
        if (params.duplicates) {
            return this.readDuplicateSnapshot(version => this.loadSummary(params, version));
        }
        return this.loadSummary(params, await this.getCatalogVersion());
    }

    private async loadSummary(params: ProductFilterParams, version: string) {
        const hierarchy = await this.getHierarchyCached(params.activeOnly, version);
        const root_count = hierarchy.rootProducts.length;
        if (!params.duplicates) {
            return { root_count, duplicate_count: 0, group_count: 0 };
        }
        const dupResult = await this.getDuplicateDetectionCached(params, version);
        return {
            root_count,
            duplicate_count: dupResult.totalDuplicates,
            group_count: dupResult.totalGroups,
        };
    }

    async findSimilar(params: ProductSimilarQueryParams): Promise<{ items: DuplicateMatch[]; total: number }> {
        if (!params.name || !params.name.trim()) {
            return { items: [], total: 0 };
        }
        const rows = await this.productRepo.find({
            ...(params.activeOnly ? { where: { is_active: true } } : {}),
            select: [
                'id', 'sku', 'name', 'category_id', 'product_type',
                'base_price', 'quantity_in_stock', 'booking_stock', 'approved_booking_stock',
                'image_url', 'is_active',
            ],
            order: { id: 'DESC' },
        });
        const matches = findSimilarProducts(
            { id: params.excludeId, name: params.name, category_id: params.categoryId },
            rows,
            { threshold: params.threshold, sameCategoryOnly: params.sameCategoryOnly },
        );
        const total = matches.length;
        const offset = (params.page - 1) * params.limit;
        const items = matches.slice(offset, offset + params.limit);
        const matchedProducts = items.map((m) => m.product).filter(Boolean);
        if (this.componentRepo && matchedProducts.some((p) => p.product_type === 'COMBO')) {
            await this.populateComboAndAvailableStock(matchedProducts);
        } else {
            attachAvailableStockToProducts(matchedProducts);
        }
        return { items, total };
    }

    private async findRootsPage(
        params: ProductPageParams,
        options?: { canViewCost?: boolean },
    ): Promise<{ items: any[]; total: number }> {
        const hierarchy = await this.getHierarchyCached(params.activeOnly);
        const stripCostFromAttributes = options?.canViewCost === false;

        let matchedRoots = hierarchy.rootProducts.filter((root) => {
            if (params.categoryId !== undefined && Number(root.category_id) !== params.categoryId) {
                return false;
            }
            if (params.kind === 'COMBO') {
                return false;
            }
            if (params.q !== '') {
                return matchesHierarchySearch(root, iterateDescendants(hierarchy, Number(root.id)), params.q, { stripCostFromAttributes });
            }
            return true;
        });

        const total = matchedRoots.length;
        if (total === 0) return { items: [], total: 0 };

        matchedRoots = [...matchedRoots].sort((a, b) =>
            this.compareHierarchyField(a, b, params.sortField as 'name' | 'sku' | 'id', params.sortDir),
        );

        const offset = (params.page - 1) * params.pageSize;
        const pageRoots = matchedRoots.slice(offset, offset + params.pageSize);
        if (pageRoots.length === 0) return { items: [], total };

        const ids = pageRoots.map(r => Number(r.id));
        const fullItems = await this.loadFullProductsByIds(ids);
        const items = fullItems.map((item) => {
            const node = hierarchy.hierarchyMap.get(Number(item.id));
            return {
                ...item,
                hierarchyLevel: node?.level ?? 0,
                childCount: node?.childCount ?? 0,
                totalDescendantCount: node?.totalDescendantCount ?? 0,
            };
        });
        return { items, total };
    }

    /**
     * Trả các biến thể cùng loại theo quy tắc ProductVariantsTab (tiền tố trước '_' đầu tiên, loại chính SKU).
     */
    async findVariants(params: ProductChildQueryParams): Promise<any[] | { items: any[]; total: number }> {
        const product = await this.productRepo.findOne({
            where: { id: params.id },
            select: ['id', 'sku', 'is_active'],
        });
        if (!product || (params.activeOnly && !product.is_active)) {
            throw new NotFoundException('Sản phẩm không tồn tại');
        }

        const baseSku = getVariantBaseSku(product.sku);
        if (!baseSku) {
            return params.page !== undefined ? { items: [], total: 0 } : [];
        }

        const qb = this.productRepo.createQueryBuilder('p');
        if (params.activeOnly) qb.andWhere('p.is_active = true');
        qb.andWhere('p.sku IS NOT NULL AND p.sku <> :ownSku', { ownSku: product.sku });
        qb.andWhere(`p.sku LIKE :prefix ESCAPE '\\'`, { prefix: `${escapeLike(baseSku)}%` });

        const trimmedQ = params.q.trim().toLowerCase();
        if (trimmedQ !== '') {
            const pattern = `%${escapeLike(trimmedQ)}%`;
            qb.andWhere(`(LOWER(p.name) LIKE :q ESCAPE '\\' OR LOWER(p.sku) LIKE :q ESCAPE '\\')`, { q: pattern });
        }

        const sortField = params.sortField ?? 'id';
        const sortDir = params.sortDir ?? 'DESC';
        qb.select('p.id', 'id').orderBy(`p.${sortField}`, sortDir);
        if (sortField !== 'id') qb.addOrderBy('p.id', 'DESC');

        if (params.page !== undefined) {
            const pageSize = params.pageSize ?? 20;
            const total = await qb.getCount();
            const idRows = await qb
                .offset((params.page - 1) * pageSize)
                .limit(pageSize)
                .getRawMany<{ id: number }>();
            const items = await this.loadFullProductsByIds(idRows.map(r => Number(r.id)));
            return { items, total };
        }

        const idRows = await qb.getRawMany<{ id: number }>();
        return this.loadFullProductsByIds(idRows.map(r => Number(r.id)));
    }

    /**
     * Trả toàn bộ hậu duệ nhiều cấp theo quy tắc cây của productHierarchy.ts.
     */
    async findDescendants(
        params: ProductChildQueryParams,
        options?: { canViewCost?: boolean },
    ): Promise<any[] | { items: any[]; total: number }> {
        const product = await this.productRepo.findOne({
            where: { id: params.id },
            select: ['id', 'sku', 'is_active'],
        });
        if (!product || (params.activeOnly && !product.is_active)) {
            throw new NotFoundException('Sản phẩm không tồn tại');
        }

        const rows = await this.loadHierarchyRows(params);
        const hierarchy = buildProductHierarchy(rows);
        let entries = Array.from(iterateDescendants(hierarchy, Number(product.id)));

        const trimmedQ = params.q.trim().toLowerCase();
        if (trimmedQ !== '') {
            const stripCostFromAttributes = options?.canViewCost === false;
            entries = entries.filter(child =>
                matchesProductSearchText(child, trimmedQ, {
                    includeAttributes: true,
                    stripCostFromAttributes,
                }),
            );
        }

        if (params.sortField && params.sortDir) {
            const { sortField, sortDir } = params;
            entries.sort((a, b) =>
                this.compareHierarchyField(a, b, sortField, sortDir),
            );
        }

        const total = entries.length;
        const pagedEntries = params.page !== undefined
            ? entries.slice((params.page - 1) * (params.pageSize ?? 20), (params.page - 1) * (params.pageSize ?? 20) + (params.pageSize ?? 20))
            : entries;

        const fullItems = await this.loadFullProductsByIds(pagedEntries.map(e => Number(e.id)));
        const items = fullItems.map(item => ({
            ...item,
            hierarchyLevel: hierarchy.hierarchyMap.get(Number(item.id))?.level ?? 1,
        }));

        return params.page !== undefined ? { items, total } : items;
    }

    private async loadComboComponentsMap(
        productIds: number[],
        componentRepo: Repository<ProductComponent> = this.componentRepo,
    ): Promise<Map<number, ProductComponent[]>> {
        const componentsByProduct = new Map<number, ProductComponent[]>();
        if (!componentRepo || productIds.length === 0) return componentsByProduct;
        const batchSize = 1000;
        for (let offset = 0; offset < productIds.length; offset += batchSize) {
            const batch = await componentRepo.find({
                where: { parent_product: { id: In(productIds.slice(offset, offset + batchSize)) } },
                relations: ['child_product'],
                loadRelationIds: { relations: ['parent_product'] },
                order: { sort_order: 'ASC' }
            });
            for (const component of batch) {
                // loadRelationIds populates parent_product with its scalar primary key.
                const parentId = component.parent_product as unknown as number;
                const components = componentsByProduct.get(parentId);
                if (components) components.push(component);
                else componentsByProduct.set(parentId, [component]);
            }
        }
        return componentsByProduct;
    }

    private async populateComboDescriptionsInternal(
        products: any[],
        componentRepo: Repository<ProductComponent> = this.componentRepo,
    ): Promise<Map<number, ProductComponent[]>> {
        // Callers pass either products or order items with a product relation.
        const comboProducts = products
            .filter(item => item.product_type === 'COMBO' || item.product?.product_type === 'COMBO')
            .map(item => item.product || item)
            .filter(product => product.id);
        const productIds = [...new Set<number>(comboProducts.map(product => Number(product.id)))];
        const componentsByProduct = await this.loadComboComponentsMap(productIds, componentRepo);

        for (const product of comboProducts) {
            const components = componentsByProduct.get(Number(product.id)) ?? [];
            if (!product.customer_description && components.length > 0) {
                product.customer_description = components
                    .map(c => c.child_product?.customer_description || c.child_product?.name || '')
                    .filter(Boolean)
                    .join('\n\n');
            }

            // AUTO-CALCULATE COMBO STOCK
            if (product.product_type === 'COMBO') {
                product.combo_components = components.map(c => ({
                    child_id: c.child_product?.id,
                    quantity: c.quantity
                }));
                
                if (components.length === 0) {
                    product.quantity_in_stock = 0;
                    product.booking_stock = 0;
                    product.approved_booking_stock = 0;
                } else {
                    let minStock = Infinity;
                    let minBooking = Infinity;
                    let minApproved = Infinity;
                    for (const c of components) {
                        const childStock = Number(c.child_product?.quantity_in_stock) || 0;
                        const childBooking = Number(c.child_product?.booking_stock) || 0;
                        const childApproved = Number(c.child_product?.approved_booking_stock) || 0;
                        const reqQty = Number(c.quantity) || 1;

                        const possibleStock = Math.floor(childStock / reqQty);
                        const possibleBooking = Math.floor(childBooking / reqQty);
                        const possibleApproved = Math.floor(childApproved / reqQty);

                        if (possibleStock < minStock) minStock = possibleStock;
                        if (possibleBooking < minBooking) minBooking = possibleBooking;
                        if (possibleApproved < minApproved) minApproved = possibleApproved;
                    }
                    product.quantity_in_stock = minStock === Infinity ? 0 : minStock;
                    product.booking_stock = minBooking === Infinity ? 0 : minBooking;
                    product.approved_booking_stock = minApproved === Infinity ? 0 : minApproved;
                }
            }
        }
        return componentsByProduct;
    }

    async populateComboDescriptions(products: any[], componentRepo: Repository<ProductComponent> = this.componentRepo) {
        await this.populateComboDescriptionsInternal(products, componentRepo);
    }

    async attachAvailableStock(
        products: any[],
        componentsByProduct?: Map<number, ProductComponent[]>,
        componentRepo: Repository<ProductComponent> = this.componentRepo,
    ): Promise<void> {
        if (!Array.isArray(products) || products.length === 0) return;
        let resolvedMap = componentsByProduct;
        if (!resolvedMap && componentRepo) {
            const missingComboIds = [...new Set<number>(
                products
                    .filter((p) => p && p.product_type === 'COMBO' && p.id && !Array.isArray(p.components))
                    .map((p) => Number(p.id)),
            )];
            if (missingComboIds.length > 0) {
                resolvedMap = await this.loadComboComponentsMap(missingComboIds, componentRepo);
            }
        }
        attachAvailableStockToProducts(products, resolvedMap);
    }

    private async populateComboAndAvailableStock(
        products: any[],
        componentRepo: Repository<ProductComponent> = this.componentRepo,
    ): Promise<void> {
        const componentsByProduct = await this.populateComboDescriptionsInternal(products, componentRepo);
        await this.attachAvailableStock(products, componentsByProduct, componentRepo);
    }



    async searchProducts(keyword: string) {
        return this.productRepo.createQueryBuilder('p')
            .where('p.name ILIKE :keyword OR p.sku ILIKE :keyword', { keyword: `%${keyword}%` })
            .leftJoinAndSelect('p.category_link', 'cat')
            .limit(5)
            .getMany();
    }

    async findOne(id: number) {
        const product = await this.productRepo.findOne({ where: { id }, relations: ['category_link'] });
        if (product) {
            await this.populateComboAndAvailableStock([product]);
            if (this.websiteService) {
                try {
                    const config = await this.websiteService.getProductWebsiteConfig(product.id);
                    if (config) (product as any).customization_config = config.customization_config;
                } catch {
                    // Table might not exist yet, ignore
                }
            }
        }
        return product;
    }

    async findOneBySku(sku: string) {
        const product = await this.productRepo.findOne({ where: { sku }, relations: ['category_link'] });
        if (product) {
            await this.populateComboAndAvailableStock([product]);
            if (this.websiteService) {
                try {
                    const config = await this.websiteService.getProductWebsiteConfig(product.id);
                    if (config) (product as any).customization_config = config.customization_config;
                } catch {
                    // Table might not exist yet, ignore
                }
            }
        }
        return product;
    }

    private cleanData(rawData: any) {
        const data = withNormalizedMinStock(rawData);
        const { boms, routings, logistics, components, patterns, front_color, back_color, size, logo, design, customer_description, processing_description, vat_description, tags, ...clean } = data;

        clean.customer_description = customer_description;
        clean.processing_description = processing_description;
        clean.vat_description = vat_description;

        if (tags !== undefined) {
            clean.tags = tags;
        }

        if (data.min_stock !== undefined) {
            clean.min_stock = data.min_stock;
        }

        if (data.website_display_name !== undefined) {
            clean.website_display_name = data.website_display_name;
        }

        if (data.contact_for_price !== undefined) {
            clean.contact_for_price = data.contact_for_price;
        }

        if (!clean.attributes && (front_color || back_color || size || logo || design)) {
            clean.attributes = { front_color, back_color, size, logo, design };
        }

        // Explicitly ensure image_url is preserved (though ...clean should cover it, being explicit helps debugging)
        if (data.image_url !== undefined) {
            clean.image_url = data.image_url;
        }

        return clean;
    }

    async create(data: Partial<Product>) {
        try {
            const clean = this.cleanData(data);
            const isCombo = clean.product_type === 'COMBO';
            if (isCombo) {
                clean.cost_price = 0;
            }
            const saved = await this.productRepo.save(clean);
            if (isCombo) {
                if (Array.isArray((data as any).components)) {
                    await this.persistComponents(saved.id, (data as any).components);
                }
                const costPrice = await this.recalculateComboCostPriceOnly(saved.id);
                saved.cost_price = costPrice;
            }
            this.invalidateDuplicateCache();
            return saved;
        } catch (error: any) {
            if (error.code === '23505') {
                throw new ConflictException(`Mã SKU "${data.sku}" đã tồn tại trên hệ thống.`);
            }
            throw error;
        }
    }

    async update(id: number, data: Partial<Product>) {
        try {
            const clean = this.cleanData(data);
            let existing: Product | null | undefined;
            if (clean.product_type === undefined && clean.cost_price !== undefined) {
                existing = await this.productRepo.findOne({ where: { id } });
            }

            const isExplicitCombo = clean.product_type === 'COMBO';
            const isExistingCombo = clean.product_type === undefined && existing?.product_type === 'COMBO';

            if (isExplicitCombo || isExistingCombo) {
                delete clean.cost_price;
            }

            if (Object.values(clean).some((v) => v !== undefined) || (!isExplicitCombo && !isExistingCombo)) {
                await this.productRepo.update(id, clean);
            }

            const updated = await this.productRepo.findOne({ where: { id } });
            const effectiveType = clean.product_type ?? updated?.product_type ?? existing?.product_type;

            if (updated && effectiveType === 'COMBO') {
                if (Array.isArray((data as any).components)) {
                    await this.persistComponents(id, (data as any).components);
                }
                const costPrice = await this.recalculateComboCostPriceOnly(id);
                updated.cost_price = costPrice;
            }

            this.invalidateDuplicateCache();
            return updated;
        } catch (error: any) {
            if (error.code === '23505') {
                throw new ConflictException(`Mã SKU "${data.sku}" đã tồn tại trên hệ thống.`);
            }
            throw error;
        }
    }

    async remove(id: number, actor?: CatalogActor | null, reason?: string | null) {
        const result = await removeCatalogRecord<Product>({
            repo: this.productRepo,
            id: Number(id),
            module: 'PRODUCT',
            notFoundMessage: 'Sản phẩm không tồn tại',
            subject: (p) => `Sản phẩm ${p.sku || `#${p.id}`}`,
            references: (p) => [
                { entity: 'SalesOrderItem', where: { product_id: p.id }, label: 'đơn bán/báo giá' },
                { entity: 'PurchaseOrderItem', where: { product_id: p.id }, label: 'đơn mua hàng' },
                { entity: 'StockHistory', where: { item_type: 'PRODUCT', item_id: p.id }, label: 'lịch sử tồn kho' },
                { entity: 'InventoryStock', where: { item_type: 'PRODUCT', item_id: p.id }, label: 'tồn kho' },
                { entity: 'InventoryVoucherItem', where: { item_type: 'PRODUCT', item_id: p.id }, label: 'phiếu kho' },
                { entity: 'GoodsReceiptItem', where: { product_id: p.id }, label: 'phiếu nhập' },
                { entity: 'GoodsIssueItem', where: { product_id: p.id }, label: 'phiếu xuất' },
                { entity: 'SalesReturnItem', where: { product_id: p.id }, label: 'phiếu trả hàng' },
                { entity: 'PurchaseReturnItem', where: { product_id: p.id }, label: 'phiếu trả hàng NCC' },
                { entity: 'ProductionOrder', where: { product_id: p.id }, label: 'lệnh sản xuất' },
                { entity: 'ProductComponent', where: { child_product: { id: p.id } }, label: 'thành phần combo' },
                { entity: 'SalesIssueAllocation', where: { sold_product_id: p.id }, label: 'phân bổ xuất bán' },
                { entity: 'SalesIssueAllocation', where: { component_product_id: p.id }, label: 'phân bổ xuất bán' },
                { entity: 'SalesReturnStockLine', where: { product_id: p.id }, label: 'phiếu trả hàng' },
                { entity: 'SampleTransactionItem', where: { product_id: p.id }, label: 'phiếu mượn mẫu' },
                { entity: 'ProductionOrderReceiptAllocation', where: { product_id: p.id }, label: 'nhập kho thành phẩm sản xuất' },
                { entity: 'ProductionConsumptionItem', where: { product_id: p.id }, label: 'quyết toán tiêu hao sản xuất' },
                { entity: 'ProductionFulfillmentOrder', where: { product_id: p.id }, label: 'lệnh PFO' },
                { entity: 'PfoMilestone', where: { product_id: p.id }, label: 'lệnh PFO' },
                { entity: 'PfoMaterialRequirement', where: { product_id: p.id }, label: 'lệnh PFO' },
                { entity: 'DesignOrder', where: { product_id: p.id }, label: 'đơn thiết kế' },
                { entity: 'PrintDesign', where: { product_id: p.id }, label: 'bản in thiết kế' },
                { entity: 'SupplierMaterial', where: { product: { id: p.id } }, label: 'bảng giá NCC' },
                { entity: 'ProductWebsiteConfig', where: { product_id: p.id }, label: 'cấu hình website' },
                { entity: 'SocialProductMapping', where: { product_id: p.id }, label: 'liên kết kênh bán mạng xã hội' },
            ],
            snapshot: (p) => ({ sku: p.sku }),
            actor,
            reason,
        });
        this.invalidateDuplicateCache();
        return result;
    }

    async setActive(id: number, active: boolean, actor?: CatalogActor | null, reason?: string | null) {
        const result = await setCatalogActive<Product>({
            repo: this.productRepo,
            id: Number(id),
            active,
            module: 'PRODUCT',
            notFoundMessage: 'Sản phẩm không tồn tại',
            subject: (p) => `sản phẩm ${p.sku || `#${p.id}`}`,
            actor,
            reason,
        });
        this.invalidateDuplicateCache();
        return result;
    }

    async createVariant(createVariantDto: CreateVariantDto): Promise<Product> {
        const { baseSku, newSku, newName, attributes } = createVariantDto;

        const baseProduct = await this.productRepo.findOne({ where: { sku: baseSku } });
        if (!baseProduct) throw new NotFoundException(`Sản phẩm gốc với SKU "${baseSku}" không tồn tại.`);

        const existingProduct = await this.productRepo.findOne({ where: { sku: newSku } });
        if (existingProduct) throw new ConflictException(`SKU biến thể "${newSku}" đã tồn tại.`);

        const baseRoutings = await this.routingRepo.find({ where: { product_id: baseProduct.id } });
        this.assertUniqueProcesses(baseRoutings);
        const { routings, logistics, components, ...baseProductClone } = baseProduct as any;

        const newVariant = this.productRepo.create({
            ...baseProductClone,
            id: undefined,
            sku: newSku,
            name: newName || baseProduct.name,
            attributes: attributes,
            quantity_in_stock: 0,
            cost_price: 0,
            category_link: baseProduct.category_link
        });

        const savedVariant = await this.productRepo.save(newVariant) as unknown as Product;

        // Sao chép BOM
        const baseBoms = await this.bomRepo.find({ where: { product_id: baseProduct.id } });
        if (baseBoms.length > 0) {
            const newBoms = baseBoms.map(b => this.bomRepo.create({ ...b, id: undefined, product_id: savedVariant.id }));
            await this.bomRepo.save(newBoms as any);
        }

        // Sao chép Routing
        if (baseRoutings.length > 0) {
            const newRoutings = baseRoutings.map(r => this.routingRepo.create({ ...r, id: undefined, product_id: savedVariant.id }));
            await this.routingRepo.save(newRoutings as any);
        }

        // Sao chép Logistics
        const baseLogistics = await this.logisticRepo.find({ where: { product_id: baseProduct.id } });
        if (baseLogistics.length > 0) {
            const newLogistics = baseLogistics.map(l => this.logisticRepo.create({ ...l, id: undefined, product_id: savedVariant.id }));
            await this.logisticRepo.save(newLogistics as any);
        }

        // Sao chép Pattern
        const basePattern = await this.patternRepo.findOne({ where: { product_id: baseProduct.id } });
        if (basePattern) {
            const newPattern = this.patternRepo.create({ ...basePattern, id: undefined, product_id: savedVariant.id } as DeepPartial<ProductPattern>);
            await this.patternRepo.save(newPattern);
        }

        await this.calculateCostPrice(savedVariant.sku);
        this.invalidateDuplicateCache();
        return savedVariant;
    }

    async getPattern(productId: number) {
        return this.patternRepo.findOne({ where: { product_id: productId } });
    }

    // --- FIX LỖI Ở ĐÂY ---
    async savePattern(productId: number, data: any) {
        let pattern = await this.patternRepo.findOne({ where: { product_id: productId } });

        if (!pattern) {
            // Ép kiểu DeepPartial<ProductPattern> để tránh lỗi nhận diện Array
            pattern = this.patternRepo.create({
                product_id: productId,
                ...data
            } as DeepPartial<ProductPattern>);
        } else {
            // Update fields
            pattern.image_url = data.image_url;
            pattern.fabric_width = data.fabric_width;
            pattern.fabric_yield = data.fabric_yield;
            pattern.details = data.details;
            pattern.note = data.note;
        }
        return this.patternRepo.save(pattern);
    }
    // --------------------

    async getWebsiteConfig(productId: number) {
        return this.websiteService?.getProductWebsiteConfig(productId) ?? null;
    }

    async saveWebsiteConfig(productId: number, config: any) {
        if (!this.websiteService) {
            throw new NotFoundException('Website module is not available');
        }
        return this.websiteService.saveProductWebsiteConfig(productId, config);
    }

    async getProductBOM(sku: string): Promise<BOM[]> {
        const product = await this.productRepo.findOne({ where: { sku } });
        if (!product) return [];

        return this.bomRepo.find({
            where: { product: { id: product.id } },
            relations: ['material']
        });
    }

    async getBomByProductSku(sku: string): Promise<BOM[]> {
        return this.getProductBOM(sku);
    }

    async saveBoms(productId: number, items: any[]) {
        if (!items || !Array.isArray(items)) return [];
        const pId = Number(productId);
        await this.bomRepo.delete({ product_id: pId });
        const newItems = items.filter(i => i.material_id).map(i => this.bomRepo.create({
            product_id: pId,
            material_id: Number(i.material_id),
            quantity: Number(i.quantity) || 0,
            waste_percent: Number(i.waste_percent) || 0
        }));
        await this.bomRepo.save(newItems as any);
        const product = await this.productRepo.findOne({ where: { id: pId } });
        if (product) await this.calculateCostPrice(product.sku);
        return { message: 'Saved' };
    }

    async getRoutings(productId: number) {
        return this.routingRepo.find({
            where: { product_id: productId },
            relations: ['supplier', 'process']
        });
    }

    private assertUniqueProcesses(items: { process_id?: number | string | null, step_name?: string }[]) {
        const seen = new Set<number>();
        for (const item of items) {
            if (!item.process_id) continue;
            const id = Number(item.process_id);
            if (seen.has(id)) {
                throw new BadRequestException(`Công đoạn "${item.step_name || id}" bị lặp trong quy trình. Mỗi công đoạn chỉ xuất hiện một lần.`);
            }
            seen.add(id);
        }
    }

    private rethrowRoutingConflict(error: any): never {
        const failure = error?.driverError ?? error;
        if (failure?.code === '23505' &&
            (!failure.constraint || failure.constraint === 'UQ_product_routings_product_process')) {
            throw new ConflictException('Công đoạn của sản phẩm vừa được người khác lưu. Tải lại rồi thử lại.');
        }
        throw error;
    }

    /** Thay toàn bộ quy trình của sản phẩm đích; lỗi giữa chừng thì giữ nguyên quy trình cũ. */
    private async replaceRoutings(productId: number, items: DeepPartial<ProductRouting>[]) {
        await this.routingRepo.manager.transaction(async manager => {
            const routings = manager.getRepository(ProductRouting);
            await manager.getRepository(Product).findOne({ where: { id: productId }, lock: { mode: 'pessimistic_write' } });
            await routings.delete({ product_id: productId });
            if (items.length) await routings.save(items.map(item => routings.create({ ...item, product_id: productId })));
        }).catch(error => this.rethrowRoutingConflict(error));
    }

    async saveRoutings(productId: number, items: any[]) {
        if (!items || !Array.isArray(items)) return [];
        this.assertUniqueProcesses(items);
        const pId = Number(productId);
        const saved = await this.routingRepo.manager.transaction(async manager => {
            const routingRepo = manager.getRepository(ProductRouting);
            const priceRepo = manager.getRepository(SupplierMaterial);
            // Tuần tự hoá các lần lưu song song cho cùng sản phẩm.
            await manager.getRepository(Product).findOne({ where: { id: pId }, lock: { mode: 'pessimistic_write' } });
            await routingRepo.delete({ product_id: pId });

            const newItems: DeepPartial<ProductRouting>[] = [];

            for (const item of items) {
                let cost = Number(item.cost) || 0;

                if (cost === 0 && item.supplier_id && item.process_id) {
                    const prices = await priceRepo.find({
                        where: { supplier_id: item.supplier_id, process_id: item.process_id }
                    });
                    const productPrice = prices.find(p => p.product_id === pId);
                    const generalPrice = prices.find(p => p.product_id === null);
                    if (productPrice) cost = Number(productPrice.price);
                    else if (generalPrice) cost = Number(generalPrice.price);
                }

                newItems.push({
                    product_id: pId,
                    process_id: item.process_id || null,
                    supplier_id: item.supplier_id || null,
                    step_name: item.step_name,
                    cost: cost,
                    is_required: Boolean(item.is_required)
                } as DeepPartial<ProductRouting>);
            }

            return routingRepo.save(newItems as ProductRouting[]);
        }).catch(error => this.rethrowRoutingConflict(error));
        const product = await this.productRepo.findOne({ where: { id: pId } });
        if (product) await this.calculateCostPrice(product.sku);
        return saved;
    }

    async getLogistics(productId: number) { return this.logisticRepo.find({ where: { product_id: productId } }); }

    async saveLogistics(productId: number, items: any[]) {
        if (!items || !Array.isArray(items)) return [];
        const pId = Number(productId);

        // 1. Xóa cũ
        await this.logisticRepo.delete({ product_id: pId });

        // 2. Tạo mới (LOẠI BỎ ID ĐỂ TRÁNH LỖI DUPLICATE KEY)
        const newItems = items.map(i => {
            const { id, ...rest } = i; // Tách ID ra khỏi object
            return this.logisticRepo.create({
                ...rest, // name, note
                product_id: pId,
                cost: Number(i.cost) || 0
            });
        });

        // 3. Lưu lại
        await this.logisticRepo.save(newItems as any);

        // 4. Tính lại giá vốn
        const product = await this.productRepo.findOne({ where: { id: pId } });
        if (product) await this.calculateCostPrice(product.sku);

        return { message: 'Saved' };
    }

    async syncToVariants(sourceProductId: number) {
        const source = await this.productRepo.findOne({ where: { id: sourceProductId } });
        if (!source) throw new NotFoundException('SP Goc khong ton tai');
        const variants = await this.productRepo.find({ where: { name: source.name, category: source.category } });
        const targets = variants.filter(v => v.id !== sourceProductId);

        const sourceBoms = await this.bomRepo.find({ where: { product_id: sourceProductId } });
        const sourceRoutings = await this.routingRepo.find({ where: { product_id: sourceProductId } });
        this.assertUniqueProcesses(sourceRoutings);
        const sourceLogistics = await this.logisticRepo.find({ where: { product_id: sourceProductId } });
        const sourcePattern = await this.patternRepo.findOne({ where: { product_id: sourceProductId } });

        for (const target of targets) {
            await this.bomRepo.delete({ product_id: target.id });
            if (sourceBoms.length) await this.bomRepo.save(sourceBoms.map(b => this.bomRepo.create({ ...b, id: undefined, product_id: target.id })) as any);

            await this.replaceRoutings(target.id, sourceRoutings.map(r => ({ ...r, id: undefined })));

            await this.logisticRepo.delete({ product_id: target.id });
            if (sourceLogistics.length) await this.logisticRepo.save(sourceLogistics.map(l => this.logisticRepo.create({ ...l, id: undefined, product_id: target.id })) as any);

            if (sourcePattern) {
                const existingPattern = await this.patternRepo.findOne({ where: { product_id: target.id } });
                if (existingPattern) {
                    await this.patternRepo.update(existingPattern.id, {
                        image_url: sourcePattern.image_url,
                        fabric_width: sourcePattern.fabric_width,
                        fabric_yield: sourcePattern.fabric_yield,
                        details: sourcePattern.details,
                        note: sourcePattern.note
                    });
                } else {
                    await this.patternRepo.save(this.patternRepo.create({ ...sourcePattern, id: undefined, product_id: target.id } as DeepPartial<ProductPattern>));
                }
            }

            await this.calculateCostPrice(target.sku);
        }
        return { message: 'Synced' };
    }

    async copyBom(sourceSku: string, targetSku: string) {
        const source = await this.productRepo.findOne({ where: { sku: sourceSku } });
        const target = await this.productRepo.findOne({ where: { sku: targetSku } });

        if (!source || !target) throw new NotFoundException('Không tìm thấy sản phẩm nguồn hoặc đích.');

        // 1. Lấy BOM nguồn
        const sourceBoms = await this.bomRepo.find({ where: { product_id: source.id } });
        if (!sourceBoms.length) throw new BadRequestException(`Sản phẩm nguồn ${sourceSku} chưa có BOM.`);

        // 2. Xóa BOM cũ của đích
        await this.bomRepo.delete({ product_id: target.id });

        // 3. Sao chép sang đích
        const newBoms = sourceBoms.map(b => this.bomRepo.create({
            product_id: target.id,
            material_id: b.material_id,
            quantity: b.quantity,
            waste_percent: b.waste_percent
        }));

        await this.bomRepo.save(newBoms as any);

        // 4. Tính lại giá vốn
        await this.calculateCostPrice(target.sku);

        return { message: `Đã sao chép ${newBoms.length} dòng BOM từ ${sourceSku} sang ${targetSku}` };
    }

    async copyRoutings(sourceSku: string, targetSku: string) {
        const source = await this.productRepo.findOne({ where: { sku: sourceSku } });
        const target = await this.productRepo.findOne({ where: { sku: targetSku } });

        if (!source || !target) throw new NotFoundException('Không tìm thấy sản phẩm nguồn hoặc đích.');

        const sourceRoutings = await this.routingRepo.find({ where: { product_id: source.id } });
        this.assertUniqueProcesses(sourceRoutings);
        if (!sourceRoutings.length) throw new BadRequestException(`Sản phẩm nguồn ${sourceSku} chưa có Quy trình gia công.`);

        const newItems = sourceRoutings.map(r => ({
            process_id: r.process_id,
            supplier_id: r.supplier_id,
            step_name: r.step_name,
            cost: r.cost,
            is_required: r.is_required
        }));

        await this.replaceRoutings(target.id, newItems);
        await this.calculateCostPrice(target.sku);

        return { message: `Đã sao chép ${newItems.length} bước gia công từ ${sourceSku} sang ${targetSku}` };
    }

    async copyLogistics(sourceSku: string, targetSku: string) {
        const source = await this.productRepo.findOne({ where: { sku: sourceSku } });
        const target = await this.productRepo.findOne({ where: { sku: targetSku } });

        if (!source || !target) throw new NotFoundException('Không tìm thấy sản phẩm nguồn hoặc đích.');

        const sourceLogistics = await this.logisticRepo.find({ where: { product_id: source.id } });
        if (!sourceLogistics.length) throw new BadRequestException(`Sản phẩm nguồn ${sourceSku} chưa có thông tin Logistics.`);

        await this.logisticRepo.delete({ product_id: target.id });

        const newItems = sourceLogistics.map(l => this.logisticRepo.create({
            product_id: target.id,
            name: l.name,
            cost: l.cost,
            note: l.note
        }));

        await this.logisticRepo.save(newItems as any);
        await this.calculateCostPrice(target.sku);

        return { message: `Đã sao chép ${newItems.length} mục Logistics từ ${sourceSku} sang ${targetSku}` };
    }

    async copySemiFinished(sourceSku: string, targetSku: string) {
        const source = await this.productRepo.findOne({ where: { sku: sourceSku } });
        const target = await this.productRepo.findOne({ where: { sku: targetSku } });

        if (!source || !target) throw new NotFoundException('Không tìm thấy sản phẩm nguồn hoặc đích.');

        const sourceComponents = await this.componentRepo.find({
            where: { parent_product: { id: source.id } },
            relations: ['child_product']
        });
        const sourceBtps = sourceComponents.filter(c => c.child_product?.product_type === 'SEMI_FINISHED');

        if (!sourceBtps.length) throw new BadRequestException(`Sản phẩm nguồn ${sourceSku} chưa có Bán thành phẩm.`);

        const targetComponents = await this.componentRepo.find({
            where: { parent_product: { id: target.id } },
            relations: ['child_product']
        });
        const targetBtpIds = targetComponents.filter(c => c.child_product?.product_type === 'SEMI_FINISHED').map(c => c.id);

        if (targetBtpIds.length > 0) {
            await this.componentRepo.delete(targetBtpIds);
        }

        let copiedCount = 0;
        for (const sourceBtpComp of sourceBtps) {
            const childProd = sourceBtpComp.child_product;
            if (!childProd) continue;

            let suffix = childProd.sku.replace(sourceSku + '_', '');
            if (suffix === childProd.sku) {
                 suffix = `BTP_${Date.now()}`;
            }

            const newPhantomSku = `${targetSku}_${suffix}_${Math.floor(Math.random() * 1000)}`;
            const newPhantomName = childProd.name.replace(source.name, target.name);

            const newPhantom = this.productRepo.create({
                sku: newPhantomSku,
                name: newPhantomName,
                unit: childProd.unit,
                product_type: 'SEMI_FINISHED',
                is_active: true,
                base_price: 0,
                cost_price: childProd.cost_price
            });

            const savedPhantom = await this.productRepo.save(newPhantom);

            const sourceBom = await this.bomRepo.find({ where: { product_id: childProd.id } });
            if (sourceBom.length > 0) {
                const newBoms = sourceBom.map(b => this.bomRepo.create({
                    product_id: savedPhantom.id,
                    material_id: b.material_id,
                    quantity: b.quantity,
                    waste_percent: b.waste_percent
                }));
                await this.bomRepo.save(newBoms as any);
            }

            await this.componentRepo.save(this.componentRepo.create({
                parent_product: target,
                child_product: savedPhantom,
                quantity: sourceBtpComp.quantity,
                sort_order: sourceBtpComp.sort_order,
                include_in_cost: Boolean(sourceBtpComp.include_in_cost)
            }));
            
            copiedCount++;
        }

        await this.calculateCostPrice(target.sku);
        this.invalidateDuplicateCache();

        return { message: `Đã sao chép ${copiedCount} Bán thành phẩm từ ${sourceSku} sang ${targetSku}` };
    }

    // --- BULK UPDATE PRICE ---
    async calculateAllCosts() {
        const products = await this.productRepo.find();
        let count = 0;

        // 1. Prioritize Standard Products first (Components)
        const standards = products.filter(p => p.product_type !== 'COMBO');
        for (const p of standards) {
            await this.calculateCostPrice(p.sku);
            count++;
        }

        // 2. Update Combos (depend on Standard Products)
        const combos = products.filter(p => p.product_type === 'COMBO');
        for (const c of combos) {
            await this.calculateCostPrice(c.sku);
            count++;
        }

        this.invalidateDuplicateCache();
        return { message: `Updated ${count} products`, count };
    }
    // -------------------------

    private calculateSellingPrice(cost: number, marginPercent: number): number {
        if (marginPercent >= 100 || marginPercent < 0) return cost;
        const marginDecimal = marginPercent / 100;
        const price = cost / (1 - marginDecimal);
        return Math.ceil(price / 1000) * 1000;
    }

    private async computeComboComponentsCost(productId: number): Promise<number> {
        // Giá vốn Combo = Tổng giá vốn các sản phẩm con cấu thành (loại trừ SEMI_FINISHED)
        const components = await this.componentRepo.find({
            where: { parent_product: { id: productId } },
            relations: ['child_product'],
        });

        let componentsCost = 0;
        for (const comp of components || []) {
            if (comp.child_product && comp.child_product.product_type !== 'SEMI_FINISHED') {
                componentsCost += Number(comp.child_product?.cost_price ?? 0) * Number(comp.quantity || 0);
            }
        }
        return componentsCost;
    }

    private async persistComponents(productId: number, items: any[]) {
        const pId = Number(productId);
        await this.componentRepo.delete({ parent_product: { id: pId } });

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const sku = item?.sku ?? item?.child_sku ?? item?.child_product?.sku;
            const childId = item?.child_product_id ?? item?.child_id;
            const child = sku
                ? await this.productRepo.findOne({ where: { sku } })
                : (childId ? await this.productRepo.findOne({ where: { id: Number(childId) } }) : null);
            if (child) {
                await this.componentRepo.save(this.componentRepo.create({
                    parent_product: { id: pId },
                    child_product: child,
                    quantity: Number(item.quantity),
                    sort_order: i + 1, // Save sort order (1-based)
                    include_in_cost: Boolean(item.include_in_cost),
                }));
            }
        }
    }

    private async recalculateComboCostPriceOnly(productId: number): Promise<number> {
        const totalCost = Math.round(await this.computeComboComponentsCost(productId));
        await this.productRepo.update(productId, { cost_price: totalCost });
        return totalCost;
    }

    async calculateCostPrice(sku: string, persist = true): Promise<any> {
        const product = await this.productRepo.findOne({ where: { sku }, relations: ['category_link'] });
        if (!product) throw new NotFoundException('SP khong ton tai');

        let totalCost = 0;
        let bomCost = 0;
        let routingCost = 0;
        let logisticsCost = 0;
        let componentsCost = 0;

        // 1. Trường hợp riêng: Sản phẩm COMBO
        if (product.product_type === 'COMBO') {
            componentsCost = await this.computeComboComponentsCost(product.id);
            totalCost = componentsCost;
        } else {
            // 2. Sản phẩm thông thường / Biến thể:
            // CÔNG THỨC: Giá vốn = Giá Tab BOM + Tab giá Gia Công + Tab giá Logistic & Khác
            // LƯU Ý: Tuyệt đối KHÔNG bao gồm giá tab Bán thành phẩm (SEMI_FINISHED / components).

            // 2.1. Tab BOM (Direct Materials)
            const boms = await this.bomRepo.find({ where: { product_id: product.id }, relations: ['material'] });
            for (const item of boms) {
                if (item.material) {
                    const waste = Number(item.waste_percent || 0) / 100;
                    const materialCost = Number(item.material.cost_price || item.material.cost_per_unit || 0);
                    bomCost += materialCost * Number(item.quantity || 0) * (1 + waste);
                }
            }

            // 2.2. Tab Gia Công (Routing Cost - chỉ tính các bước bắt buộc is_required = true)
            const routings = await this.routingRepo.find({ where: { product_id: product.id } });
            routings.forEach(r => {
                if (r.is_required) routingCost += Number(r.cost || 0);
            });

            // 2.3. Tab Logistic & Khác (Logistics Cost)
            const logistics = await this.logisticRepo.find({ where: { product_id: product.id } });
            logistics.forEach(l => { logisticsCost += Number(l.cost || 0); });

            // 2.4. Tab Bán Thành Phẩm (BTP): Mặc định KHÔNG tính vào giá vốn, CHỈ tính khi người dùng manual check 'include_in_cost === true'
            const btpComponents = await this.componentRepo.find({
                where: { parent_product: { id: product.id } },
                relations: ['child_product']
            });
            for (const comp of btpComponents) {
                if (comp.include_in_cost && comp.child_product) {
                    componentsCost += Number(comp.child_product.cost_price || 0) * Number(comp.quantity || 0);
                }
            }

            totalCost = bomCost + routingCost + logisticsCost + componentsCost;
        }

        totalCost = Math.round(totalCost);

        let margin = Number(product.profit_margin);
        if (!margin && product.category_link) {
            margin = Number(product.category_link.profit_margin);
        }
        if (!margin) margin = 30;

        const sellingPrice = this.calculateSellingPrice(totalCost, margin);

        if (persist) {
            product.cost_price = totalCost;
            product.base_price = sellingPrice;
            await this.productRepo.save(product);
            this.invalidateDuplicateCache();
        }

        return {
            sku,
            new_cost_price: totalCost,
            new_base_price: sellingPrice,
            margin_used: margin,
            breakdowns: {
                boms: Math.round(bomCost),
                routings: Math.round(routingCost),
                logistics: Math.round(logisticsCost),
                btp: Math.round(componentsCost),
                components: Math.round(componentsCost)
            }
        };
    }

    async getCostBreakdowns(productIds: number[]): Promise<Record<number, { boms: number, routings: number, logistics: number, components: number }>> {
        if (!productIds || productIds.length === 0) return {};
        
        const result: Record<number, { boms: number, routings: number, logistics: number, components: number }> = {};
        for (const id of productIds) {
            result[id] = { boms: 0, routings: 0, logistics: 0, components: 0 };
        }

        // 1. BOM (Direct Materials)
        const boms = await this.bomRepo.find({ where: { product_id: In(productIds) }, relations: ['material'] });
        for (const item of boms) {
            if (item.material) {
                const waste = Number(item.waste_percent || 0) / 100;
                const materialCost = Number(item.material.cost_price || item.material.cost_per_unit || 0);
                result[item.product_id].boms += materialCost * Number(item.quantity || 0) * (1 + waste);
            }
        }

        // 2. Routings
        const routings = await this.routingRepo.find({ where: { product_id: In(productIds), is_required: true } });
        for (const r of routings) {
            result[r.product_id].routings += Number(r.cost || 0);
        }

        // 3. Logistics
        const logistics = await this.logisticRepo.find({ where: { product_id: In(productIds) } });
        for (const l of logistics) {
            result[l.product_id].logistics += Number(l.cost || 0);
        }

        // 4. Components (Chỉ tính cho COMBO hoặc BTP có include_in_cost = true)
        const components = await this.componentRepo.find({
            where: { parent_product: { id: In(productIds) } },
            relations: ['child_product', 'parent_product']
        });
        for (const c of components) {
             const parentId = c.parent_product?.id;
             if (parentId && c.child_product) {
                 const isComboItem = c.child_product.product_type !== 'SEMI_FINISHED';
                 const isBtpIncluded = c.child_product.product_type === 'SEMI_FINISHED' && Boolean(c.include_in_cost);
                 if (isComboItem || isBtpIncluded) {
                     result[parentId].components += Number(c.child_product.cost_price || 0) * Number(c.quantity || 0);
                 }
             }
        }

        return result;
    }

    async updatePricesByCategory(categoryId: number, newMargin: number) {
        const products = await this.productRepo.find({ where: { category_id: categoryId } });
        for (const p of products) {
            if (!p.profit_margin) {
                const newPrice = this.calculateSellingPrice(Number(p.cost_price), newMargin);
                p.base_price = newPrice;
                await this.productRepo.save(p);
            }
        }
        this.invalidateDuplicateCache();
    }

    async updateSizesByCategory(categoryId: number, newSize: string) {
        let updatedCount = 0;
        if (!newSize) return updatedCount;
        const products = await this.productRepo.find({ where: { category_id: categoryId } });
        for (const p of products) {
            let attrs = p.attributes;
            if (typeof attrs === 'string') {
                try {
                    attrs = JSON.parse(attrs);
                } catch (e) {
                    attrs = {};
                }
            }
            if (!attrs || typeof attrs !== 'object') attrs = {};
            
            // Chỉ cập nhật nếu sản phẩm chưa có giá trị kích thước
            if (!attrs.size) {
                attrs.size = newSize;
                p.attributes = attrs;
                await this.productRepo.save(p);
                updatedCount++;
            }
        }
        if (updatedCount > 0) this.invalidateDuplicateCache();
        return updatedCount;
    }

    async getComboComponents(sku: string) {
        const product = await this.productRepo.findOne({ where: { sku } });
        if (!product) return [];
        const components = await this.componentRepo.find({
            where: { parent_product: { id: product.id } },
            relations: ['child_product']
        });
        await this.attachAvailableStock(components.map((c) => c.child_product).filter(Boolean));
        return components;
    }

    async addComponent(parentSku: string, childSku: string, quantity: number) {
        const parent = await this.productRepo.findOne({ where: { sku: parentSku } });
        const child = await this.productRepo.findOne({ where: { sku: childSku } });
        if (!parent || !child) throw new NotFoundException('SP khong ton tai');

        let comp = await this.componentRepo.findOne({
            where: { parent_product: { id: parent.id }, child_product: { id: child.id } }
        });

        if (comp) {
            comp.quantity = quantity;
        } else {
            comp = this.componentRepo.create({
                parent_product: parent,
                child_product: child,
                quantity: quantity
            });
        }
        const saved = await this.componentRepo.save(comp);
        await this.calculateCostPrice(parent.sku);
        return saved;
    }

    async removeComponent(id: number) {
        const comp = await this.componentRepo.findOne({ where: { id }, relations: ['parent_product'] });
        if (comp) {
            const parentSku = comp.parent_product.sku;
            await this.componentRepo.delete(id);
            await this.calculateCostPrice(parentSku);
        }
        return { message: 'Deleted' };
    }

    async saveComponents(productId: number, items: any[]) {
        if (!items || !Array.isArray(items)) return [];
        const pId = Number(productId);

        await this.persistComponents(pId, items);

        const parent = await this.productRepo.findOne({ where: { id: pId } });
        if (parent) await this.calculateCostPrice(parent.sku);

        return { message: 'Updated' };
    }

    async importFromExcel(b: Buffer) { return 0; }

    async getSalesHistory(productId: number) {
        const product = await this.productRepo.findOne({ where: { id: productId } });
        if (!product) return [];

        const sql = `
            SELECT 
                soi.id,
                soi.sku,
                soi.quantity,
                soi.unit_price,
                COALESCE(NULLIF(soi.total_price, 0), soi.subtotal, soi.quantity * soi.unit_price, 0) as total_price,
                COALESCE(ret.returned_quantity, 0) as returned_quantity,
                COALESCE(ret.returned_amount, 0) as returned_amount,
                so.id as order_id,
                so.order_code,
                so.order_date,
                COALESCE(so.customer_name, c.name, 'N/A') as customer_name,
                so.status,
                so.delivery_date
            FROM sales_order_items soi
            JOIN sales_orders so ON soi.order_id = so.id
            LEFT JOIN customers c ON so.customer_id = c.id
            LEFT JOIN (
                SELECT
                    ri.sales_order_item_id,
                    COALESCE(SUM(ri.received_quantity), 0) as returned_quantity,
                    COALESCE(SUM(ri.line_total), 0) as returned_amount
                FROM sales_return_items ri
                INNER JOIN sales_returns sr ON ri.sales_return_id = sr.id
                WHERE sr.status IN ('RECEIVED', 'COMPLETED')
                  AND ri.sales_order_item_id IS NOT NULL
                GROUP BY ri.sales_order_item_id
            ) ret ON ret.sales_order_item_id = soi.id
            WHERE (soi.product_id = $1 OR soi.sku = $2)
              AND ${excludeInternalProductionSql('so', '$3')}
            ORDER BY so.order_date DESC NULLS LAST, so.id DESC
        `;
        return this.productRepo.manager.query(sql, [product.id, product.sku, INTERNAL_PRODUCTION_CUSTOMER_NAME]);
    }

    // ==========================================
    // PACKING SPECS (QUY CÁCH ĐÓNG GÓI)
    // ==========================================
    async getPackingSpecs(query?: { category_id?: number; product_id?: number; lite?: boolean }) {
        try {
            if (query?.lite) {
                // Bản gọn cho giao hàng: không nạp loại/sản phẩm để ghép mảng.
                const rows = await this.packingSpecRepo.find({
                    select: ['id', 'name', 'length_cm', 'width_cm', 'height_cm', 'weight_gram', 'quantity_per_package',
                        'category_id', 'product_id', 'category_ids', 'product_ids'],
                    order: { id: 'ASC' },
                });
                // Bảng loại nhỏ: nạp id + name để giữ nhãn [tên loại] ở ô chọn giao hàng.
                const liteCategories = await this.productRepo.manager.find(Category, { select: ['id', 'name'] });
                const liteCatMap = new Map(liteCategories.map(c => [c.id, { id: c.id, name: c.name }]));
                const lite = rows.map(s => {
                    const catIds = Array.isArray(s.category_ids) && s.category_ids.length > 0 ? s.category_ids : (s.category_id ? [s.category_id] : []);
                    return {
                        ...s,
                        category_ids: catIds,
                        product_ids: Array.isArray(s.product_ids) && s.product_ids.length > 0 ? s.product_ids : (s.product_id ? [s.product_id] : []),
                        categories: catIds.map(id => liteCatMap.get(id)).filter(Boolean),
                    };
                });
                if (query.category_id) return lite.filter(s => s.category_ids.length === 0 || s.category_ids.includes(Number(query.category_id)));
                if (query.product_id) return lite.filter(s => s.product_ids.length === 0 || s.product_ids.includes(Number(query.product_id)));
                return lite;
            }
            const specs = await this.packingSpecRepo.find({
                order: { id: 'ASC' },
                relations: ['category', 'product']
            });

            // Map all categories and products for multi-choice references
            const allCategories = await this.productRepo.manager.find(Category);
            const catMap = new Map(allCategories.map(c => [c.id, c]));

            const allProducts = await this.productRepo.find({
                select: ['id', 'name', 'sku', 'category_id']
            });
            const prodMap = new Map(allProducts.map(p => [p.id, p]));

            const enriched = specs.map(s => {
                let catIds = Array.isArray(s.category_ids) && s.category_ids.length > 0 
                    ? s.category_ids 
                    : (s.category_id ? [s.category_id] : []);
                let prodIds = Array.isArray(s.product_ids) && s.product_ids.length > 0
                    ? s.product_ids
                    : (s.product_id ? [s.product_id] : []);

                const categories = catIds.map(id => catMap.get(id)).filter(Boolean);
                const products = prodIds.map(id => prodMap.get(id)).filter(Boolean);

                return {
                    ...s,
                    category_ids: catIds,
                    product_ids: prodIds,
                    categories,
                    products
                };
            });

            if (query?.category_id) {
                const catId = Number(query.category_id);
                return enriched.filter(s => s.category_ids.length === 0 || s.category_ids.includes(catId));
            }
            if (query?.product_id) {
                const pId = Number(query.product_id);
                return enriched.filter(s => s.product_ids.length === 0 || s.product_ids.includes(pId));
            }

            return enriched;
        } catch (e) {
            console.error('[ProductsService] getPackingSpecs error:', e);
            return [];
        }
    }

    async createPackingSpec(data: any) {
        const length = Number(data.length_cm) || 0;
        const width = Number(data.width_cm) || 0;
        const height = Number(data.height_cm) || 0;
        const volumetric = data.volumetric_weight_gram !== undefined && data.volumetric_weight_gram !== null
            ? Number(data.volumetric_weight_gram)
            : Math.round((length * width * height) / 6);

        const categoryIds = Array.isArray(data.category_ids)
            ? data.category_ids.map(Number).filter(Boolean)
            : (data.category_id ? [Number(data.category_id)] : []);

        const productIds = Array.isArray(data.product_ids)
            ? data.product_ids.map(Number).filter(Boolean)
            : (data.product_id ? [Number(data.product_id)] : []);

        const spec = this.packingSpecRepo.create({
            category_id: categoryIds[0] || null,
            product_id: productIds[0] || null,
            category_ids: categoryIds,
            product_ids: productIds,
            name: data.name?.trim(),
            package_type: data.package_type || 'Bao tải',
            quantity_per_package: Number(data.quantity_per_package) || 1,
            length_cm: length,
            width_cm: width,
            height_cm: height,
            weight_gram: Number(data.weight_gram) || 0,
            volumetric_weight_gram: volumetric,
            note: data.note || null,
            is_default: !!data.is_default,
        });

        return this.packingSpecRepo.save(spec);
    }

    async updatePackingSpec(id: number, data: any) {
        const spec = await this.packingSpecRepo.findOne({ where: { id } });
        if (!spec) throw new NotFoundException('Không tìm thấy quy cách đóng gói');

        const length = data.length_cm !== undefined ? Number(data.length_cm) : spec.length_cm;
        const width = data.width_cm !== undefined ? Number(data.width_cm) : spec.width_cm;
        const height = data.height_cm !== undefined ? Number(data.height_cm) : spec.height_cm;
        const volumetric = data.volumetric_weight_gram !== undefined && data.volumetric_weight_gram !== null
            ? Number(data.volumetric_weight_gram)
            : Math.round((length * width * height) / 6);

        let categoryIds = spec.category_ids || [];
        if (data.category_ids !== undefined) {
            categoryIds = Array.isArray(data.category_ids)
                ? data.category_ids.map(Number).filter(Boolean)
                : (data.category_id ? [Number(data.category_id)] : []);
        } else if (data.category_id !== undefined) {
            categoryIds = data.category_id ? [Number(data.category_id)] : [];
        }

        let productIds = spec.product_ids || [];
        if (data.product_ids !== undefined) {
            productIds = Array.isArray(data.product_ids)
                ? data.product_ids.map(Number).filter(Boolean)
                : (data.product_id ? [Number(data.product_id)] : []);
        } else if (data.product_id !== undefined) {
            productIds = data.product_id ? [Number(data.product_id)] : [];
        }

        Object.assign(spec, {
            category_id: categoryIds[0] || null,
            product_id: productIds[0] || null,
            category_ids: categoryIds,
            product_ids: productIds,
            name: data.name !== undefined ? data.name.trim() : spec.name,
            package_type: data.package_type !== undefined ? data.package_type : spec.package_type,
            quantity_per_package: data.quantity_per_package !== undefined ? Number(data.quantity_per_package) : spec.quantity_per_package,
            length_cm: length,
            width_cm: width,
            height_cm: height,
            weight_gram: data.weight_gram !== undefined ? Number(data.weight_gram) : spec.weight_gram,
            volumetric_weight_gram: volumetric,
            note: data.note !== undefined ? data.note : spec.note,
            is_default: data.is_default !== undefined ? !!data.is_default : spec.is_default,
        });

        return this.packingSpecRepo.save(spec);
    }

    async deletePackingSpec(id: number) {
        const spec = await this.packingSpecRepo.findOne({ where: { id } });
        if (!spec) throw new NotFoundException('Không tìm thấy quy cách đóng gói');
        await this.packingSpecRepo.remove(spec);
        return { message: 'Đã xóa quy cách đóng gói' };
    }

    /** Batch-load combo components once per distinct parent SKU. */
    async getComboComponentsBySkus(skus: string[], stockOnly = false): Promise<Map<string, ProductComponent[]>> {
        const uniqueSkus = [...new Set(skus.filter(Boolean))];
        const result = new Map<string, ProductComponent[]>();
        if (uniqueSkus.length === 0) return result;

        const batchSize = 1000;
        const skuByProductId = new Map<number, string>();
        for (let offset = 0; offset < uniqueSkus.length; offset += batchSize) {
            const products = await this.productRepo.find({
                select: ['id', 'sku'],
                where: { sku: In(uniqueSkus.slice(offset, offset + batchSize)) },
            });
            for (const p of products) {
                skuByProductId.set(Number(p.id), p.sku);
                if (!result.has(p.sku)) {
                    result.set(p.sku, []);
                }
            }
        }

        const productIds = [...skuByProductId.keys()];
        for (let offset = 0; offset < productIds.length; offset += batchSize) {
            const components = await this.componentRepo.find({
                select: stockOnly ? {
                    id: true, parent_product: true, quantity: true,
                    child_product: { id: true, approved_booking_stock: true },
                } : undefined,
                where: { parent_product: { id: In(productIds.slice(offset, offset + batchSize)) } },
                relations: ['child_product'],
                loadRelationIds: { relations: ['parent_product'] },
                order: { sort_order: 'ASC' },
            });
            for (const comp of components) {
                // loadRelationIds populates parent_product with its scalar primary key.
                const parentId = Number(comp.parent_product as unknown as number);
                const sku = skuByProductId.get(parentId);
                if (!sku) continue;
                const list = result.get(sku);
                if (list) list.push(comp);
                else result.set(sku, [comp]);
            }
        }
        return result;
    }
}
