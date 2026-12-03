import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import * as dayjs from 'dayjs';
import {
  InventoryVoucher,
  InventoryVoucherStatus,
  InventoryVoucherType,
} from './entities/inventory-voucher.entity';
import { InventoryVoucherItem } from './entities/inventory-voucher-item.entity';
import { InventoryStock } from './inventory-stock.entity';
import { StockHistory } from './stock-history.entity';
import { Warehouse } from './entities/warehouse.entity';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { InventoryService } from './inventory.service';
import { WarehousesService } from './warehouses.service';

export interface VoucherItemInput {
  warehouse_code?: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  quantity: number;
  unit_cost?: number;
  note?: string | null;
}

export interface CreateInventoryVoucherDto {
  code?: string;
  voucher_type?: InventoryVoucherType | string;
  warehouse_code: string;
  effective_date?: string;
  import_batch_key?: string | null;
  note?: string | null;
  items: VoucherItemInput[];
}

export interface UpdateInventoryVoucherDto {
  warehouse_code?: string;
  effective_date?: string;
  import_batch_key?: string | null;
  note?: string | null;
  items?: VoucherItemInput[];
}

export interface VoucherActor {
  id?: number | null;
  name?: string;
}

export interface ReconciliationLineInput {
  warehouse_code: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code?: string | null;
  item_name?: string | null;
  unit?: string | null;
  quantity: number;
  unit_cost: number;
  book_quantity?: number | null;
  note?: string | null;
}

export interface ReconciliationLineResult {
  line_no: number;
  warehouse_code: string;
  warehouse_name: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  item_name: string;
  unit: string;
  opening_qty: number;
  unit_cost: number;
  line_value: number;
  before_warehouse_qty: number;
  projected_warehouse_qty: number;
  current_live_warehouse_qty: number;
  before_total_qty: number;
  projected_total_qty: number;
  has_history: boolean;
  history_count: number;
  eligible: boolean;
  conflict_reason: string | null;
  note: string | null;
}

export interface OpeningReconciliationResult {
  status: string;
  lines: ReconciliationLineResult[];
  summary: {
    total_lines: number;
    eligible_lines: number;
    conflict_lines: number;
    total_quantity: number;
    total_value: number;
    before_warehouse_total_qty: number;
    after_warehouse_total_qty: number;
    delta_qty: number;
    can_post: boolean;
  };
}

function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function buildStockKey(
  warehouseCode: string,
  itemType: 'PRODUCT' | 'MATERIAL',
  itemId: number,
): string {
  return `${warehouseCode}::${itemType}::${Number(itemId)}`;
}

export function buildMasterKey(
  itemType: 'PRODUCT' | 'MATERIAL',
  itemId: number,
): string {
  return `${itemType}::${Number(itemId)}`;
}

/**
 * Pure helper computing before/after stock reconciliation & conflict detection for OPENING vouchers.
 */
export function computeOpeningReconciliation(params: {
  status: string;
  lines: ReconciliationLineInput[];
  warehouseStockMap: Map<string, number>;
  masterStockMap: Map<string, { code: string; name: string; unit: string; quantity_in_stock: number }>;
  historyCountMap: Map<string, number>;
  warehouseMap: Map<string, { name: string; is_active: boolean }>;
}): OpeningReconciliationResult {
  const { status, lines, warehouseStockMap, masterStockMap, historyCountMap, warehouseMap } = params;
  const isPosted = status === InventoryVoucherStatus.POSTED;

  const seenKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  for (const line of lines) {
    const key = buildStockKey(line.warehouse_code, line.item_type, line.item_id);
    if (seenKeys.has(key)) {
      duplicateKeys.add(key);
    }
    seenKeys.add(key);
  }

  const distinctBeforeWhTotals = new Map<string, number>();
  const distinctAfterWhTotals = new Map<string, number>();

  const resultLines: ReconciliationLineResult[] = lines.map((line, index) => {
    const stockKey = buildStockKey(line.warehouse_code, line.item_type, line.item_id);
    const masterKey = buildMasterKey(line.item_type, line.item_id);
    const master = masterStockMap.get(masterKey);
    const wh = warehouseMap.get(line.warehouse_code);

    const openingQty = round2(Number(line.quantity || 0));
    const unitCost = round2(Number(line.unit_cost || 0));
    const lineValue = round2(openingQty * unitCost);
    const liveWhQty = round2(warehouseStockMap.get(stockKey) ?? 0);
    const historyCount = historyCountMap.get(stockKey) ?? 0;
    const hasHistory = historyCount > 0;
    const liveTotalQty = round2(master?.quantity_in_stock ?? 0);

    const beforeWhQty = isPosted
      ? round2(line.book_quantity !== null && line.book_quantity !== undefined ? Number(line.book_quantity) : 0)
      : liveWhQty;
    const projectedWhQty = round2(beforeWhQty + openingQty);

    const beforeTotalQty = isPosted ? round2(liveTotalQty - (line.warehouse_code === 'KHO_MAU' ? 0 : openingQty)) : liveTotalQty;
    const projectedTotalQty = isPosted
      ? liveTotalQty
      : round2(liveTotalQty + (line.warehouse_code === 'KHO_MAU' ? 0 : openingQty));

    let conflictReason: string | null = null;
    if (!isPosted) {
      if (!master) {
        conflictReason = 'Mã hàng không tồn tại';
      } else if (!wh) {
        conflictReason = `Kho ${line.warehouse_code} không tồn tại`;
      } else if (!wh.is_active) {
        conflictReason = `Kho ${wh.name} (${line.warehouse_code}) đã ngừng hoạt động`;
      } else if (duplicateKeys.has(stockKey)) {
        conflictReason = 'Dòng bị trùng kho và mã hàng trong cùng phiếu';
      } else if (openingQty < 0 || unitCost < 0) {
        conflictReason = 'Số lượng hoặc đơn giá vốn không được âm';
      } else if (hasHistory) {
        conflictReason = `Đã có ${historyCount} giao dịch StockHistory tại kho ${line.warehouse_code}`;
      } else if (liveWhQty !== 0) {
        conflictReason = `Kho ${line.warehouse_code} đã có số dư tồn hiện tại (${liveWhQty})`;
      }
    }

    if (!distinctBeforeWhTotals.has(stockKey)) {
      distinctBeforeWhTotals.set(stockKey, beforeWhQty);
      distinctAfterWhTotals.set(stockKey, projectedWhQty);
    } else if (!isPosted) {
      // Accumulate if malformed duplicate lines exist in preview
      distinctAfterWhTotals.set(stockKey, round2((distinctAfterWhTotals.get(stockKey) ?? 0) + openingQty));
    }

    return {
      line_no: index + 1,
      warehouse_code: line.warehouse_code,
      warehouse_name: wh?.name || line.warehouse_code,
      item_type: line.item_type,
      item_id: Number(line.item_id),
      item_code: line.item_code || master?.code || `#${line.item_id}`,
      item_name: line.item_name || master?.name || '',
      unit: line.unit || master?.unit || '',
      opening_qty: openingQty,
      unit_cost: unitCost,
      line_value: lineValue,
      before_warehouse_qty: beforeWhQty,
      projected_warehouse_qty: projectedWhQty,
      current_live_warehouse_qty: liveWhQty,
      before_total_qty: beforeTotalQty,
      projected_total_qty: projectedTotalQty,
      has_history: hasHistory,
      history_count: historyCount,
      eligible: conflictReason === null,
      conflict_reason: conflictReason,
      note: line.note ?? null,
    };
  });

  const eligibleLines = resultLines.filter((l) => l.eligible).length;
  const conflictLines = resultLines.length - eligibleLines;
  const totalQuantity = round2(resultLines.reduce((sum, l) => sum + l.opening_qty, 0));
  const totalValue = round2(resultLines.reduce((sum, l) => sum + l.line_value, 0));
  const beforeWarehouseTotalQty = round2(
    Array.from(distinctBeforeWhTotals.values()).reduce((sum, v) => sum + v, 0),
  );
  const afterWarehouseTotalQty = round2(
    Array.from(distinctAfterWhTotals.values()).reduce((sum, v) => sum + v, 0),
  );
  const deltaQty = round2(afterWarehouseTotalQty - beforeWarehouseTotalQty);

  return {
    status,
    lines: resultLines,
    summary: {
      total_lines: resultLines.length,
      eligible_lines: eligibleLines,
      conflict_lines: conflictLines,
      total_quantity: totalQuantity,
      total_value: totalValue,
      before_warehouse_total_qty: beforeWarehouseTotalQty,
      after_warehouse_total_qty: afterWarehouseTotalQty,
      delta_qty: deltaQty,
      can_post:
        status === InventoryVoucherStatus.DRAFT &&
        resultLines.length > 0 &&
        conflictLines === 0,
    },
  };
}

@Injectable()
export class InventoryVouchersService {
  constructor(
    @InjectRepository(InventoryVoucher)
    private readonly voucherRepo: Repository<InventoryVoucher>,
    @InjectRepository(InventoryVoucherItem)
    private readonly voucherItemRepo: Repository<InventoryVoucherItem>,
    @InjectRepository(InventoryStock)
    private readonly stockRepo: Repository<InventoryStock>,
    @InjectRepository(StockHistory)
    private readonly historyRepo: Repository<StockHistory>,
    @InjectRepository(Warehouse)
    private readonly warehouseRepo: Repository<Warehouse>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Material)
    private readonly materialRepo: Repository<Material>,
    private readonly inventoryService: InventoryService,
    private readonly warehousesService: WarehousesService,
  ) {}

  private normalizeDate(input?: string): string {
    const raw = (input || dayjs().format('YYYY-MM-DD')).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !dayjs(raw, 'YYYY-MM-DD', true).isValid()) {
      throw new BadRequestException('Ngày hiệu lực không hợp lệ (định dạng YYYY-MM-DD)');
    }
    return raw;
  }

  private generateCode(voucherType: string): string {
    const prefix = voucherType === InventoryVoucherType.COUNT ? 'KK' : 'TDK';
    const stamp = dayjs().format('YYYYMMDD');
    const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    return `${prefix}-${stamp}-${rand}`;
  }

  private async normalizeAndValidateItems(
    headerWarehouseCode: string,
    items: VoucherItemInput[],
    manager?: EntityManager,
  ): Promise<Partial<InventoryVoucherItem>[]> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('Phiếu phải có ít nhất 1 dòng hàng hóa');
    }

    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;

    const productIds = Array.from(
      new Set(items.filter((i) => i.item_type === 'PRODUCT').map((i) => Number(i.item_id))),
    );
    const materialIds = Array.from(
      new Set(items.filter((i) => i.item_type === 'MATERIAL').map((i) => Number(i.item_id))),
    );

    const [products, materials] = await Promise.all([
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
    ]);

    const productMap = new Map<number, Product>(products.map((p) => [p.id, p]));
    const materialMap = new Map<number, Material>(materials.map((m) => [m.id, m]));
    const seenLineKeys = new Set<string>();
    const checkedWarehouses = new Set<string>([headerWarehouseCode]);

    const normalized: Partial<InventoryVoucherItem>[] = [];
    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      if (raw.item_type !== 'PRODUCT' && raw.item_type !== 'MATERIAL') {
        throw new BadRequestException(`Dòng ${i + 1}: item_type phải là PRODUCT hoặc MATERIAL`);
      }

      const itemId = Number(raw.item_id);
      if (!Number.isSafeInteger(itemId) || itemId <= 0) {
        throw new BadRequestException(`Dòng ${i + 1}: item_id không hợp lệ`);
      }

      const lineWh = (raw.warehouse_code || headerWarehouseCode).trim();
      if (!checkedWarehouses.has(lineWh)) {
        await this.warehousesService.assertActiveWarehouse(lineWh, manager);
        checkedWarehouses.add(lineWh);
      }

      const lineKey = buildStockKey(lineWh, raw.item_type, itemId);
      if (seenLineKeys.has(lineKey)) {
        throw new BadRequestException(
          `Dòng ${i + 1}: bị trùng mã hàng tại kho ${lineWh} trong cùng phiếu`,
        );
      }
      seenLineKeys.add(lineKey);

      const qty = Number(raw.quantity);
      if (!Number.isFinite(qty) || qty < 0) {
        throw new BadRequestException(`Dòng ${i + 1}: số lượng phải >= 0`);
      }

      const unitCost = raw.unit_cost !== undefined ? Number(raw.unit_cost) : 0;
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        throw new BadRequestException(`Dòng ${i + 1}: đơn giá vốn phải >= 0`);
      }

      let itemCode = '';
      let itemName = '';
      let unit = '';
      if (raw.item_type === 'PRODUCT') {
        const prod = productMap.get(itemId);
        if (!prod) {
          throw new BadRequestException(`Dòng ${i + 1}: sản phẩm #${itemId} không tồn tại`);
        }
        itemCode = prod.sku;
        itemName = prod.name;
        unit = prod.unit || '';
      } else {
        const mat = materialMap.get(itemId);
        if (!mat) {
          throw new BadRequestException(`Dòng ${i + 1}: nguyên phụ liệu #${itemId} không tồn tại`);
        }
        itemCode = mat.code;
        itemName = mat.name;
        unit = mat.unit || '';
      }

      const roundedQty = round2(qty);
      const roundedCost = round2(unitCost);
      normalized.push({
        warehouse_code: lineWh,
        item_type: raw.item_type,
        item_id: itemId,
        item_code: itemCode,
        item_name: itemName,
        unit,
        quantity: roundedQty,
        unit_cost: roundedCost,
        total_value: round2(roundedQty * roundedCost),
        note: raw.note ? String(raw.note).trim() : null,
        line_no: i + 1,
      });
    }

    return normalized;
  }

  async list(query?: {
    type?: string;
    status?: string;
    warehouse_code?: string;
  }): Promise<InventoryVoucher[]> {
    const qb = this.voucherRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.items', 'items')
      .orderBy('v.created_at', 'DESC')
      .addOrderBy('items.line_no', 'ASC');

    if (query?.type) {
      qb.andWhere('v.voucher_type = :type', { type: query.type });
    }
    if (query?.status) {
      qb.andWhere('v.status = :status', { status: query.status });
    }
    if (query?.warehouse_code) {
      qb.andWhere('v.warehouse_code = :warehouse_code', {
        warehouse_code: query.warehouse_code,
      });
    }

    return qb.getMany();
  }

  async getById(id: number): Promise<InventoryVoucher> {
    const voucher = await this.voucherRepo.findOne({
      where: { id },
      relations: ['items'],
      order: { items: { line_no: 'ASC' } },
    });
    if (!voucher) {
      throw new NotFoundException('Phiếu kho không tồn tại');
    }
    return voucher;
  }

  async create(
    dto: CreateInventoryVoucherDto,
    actor: VoucherActor = {},
  ): Promise<InventoryVoucher> {
    const voucherType = (dto.voucher_type || InventoryVoucherType.OPENING).trim().toUpperCase();
    if (voucherType !== InventoryVoucherType.OPENING) {
      throw new BadRequestException(
        'Hiện chỉ hỗ trợ lập phiếu tồn đầu kỳ (OPENING)',
      );
    }

    const wh = await this.warehousesService.assertActiveWarehouse(dto.warehouse_code);
    const effectiveDate = this.normalizeDate(dto.effective_date);
    const code = (dto.code || this.generateCode(voucherType)).trim().toUpperCase();
    const batchKey = dto.import_batch_key ? dto.import_batch_key.trim() : null;

    if (batchKey) {
      const existingBatch = await this.voucherRepo.findOne({
        where: { import_batch_key: batchKey },
      });
      if (existingBatch) {
        throw new ConflictException(`Khóa lần nhập "${batchKey}" đã tồn tại (${existingBatch.code})`);
      }
    }

    const existingCode = await this.voucherRepo.findOne({ where: { code } });
    if (existingCode) {
      throw new ConflictException(`Mã phiếu "${code}" đã tồn tại`);
    }

    const actorName = actor.name || 'System';

    return this.voucherRepo.manager.transaction(async (manager) => {
      const normalizedItems = await this.normalizeAndValidateItems(
        wh.code,
        dto.items,
        manager,
      );

      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);

      const voucher = vRepo.create({
        code,
        voucher_type: voucherType,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: wh.code,
        effective_date: effectiveDate,
        import_batch_key: batchKey,
        note: dto.note ? dto.note.trim() : null,
        created_by: actorName,
        created_by_id: actor.id ?? null,
        updated_by: actorName,
      });

      const savedVoucher = await vRepo.save(voucher);
      const itemEntities = normalizedItems.map((item) =>
        itemRepo.create({
          ...item,
          voucher_id: savedVoucher.id,
        }),
      );
      await itemRepo.save(itemEntities);

      return vRepo.findOneOrFail({
        where: { id: savedVoucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });
  }

  async update(
    id: number,
    dto: UpdateInventoryVoucherDto,
    actor: VoucherActor = {},
  ): Promise<InventoryVoucher> {
    const actorName = actor.name || 'System';

    return this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);

      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException('Chỉ được sửa phiếu ở trạng thái Nháp (DRAFT)');
      }

      if (dto.warehouse_code !== undefined) {
        const wh = await this.warehousesService.assertActiveWarehouse(
          dto.warehouse_code,
          manager,
        );
        voucher.warehouse_code = wh.code;
      } else {
        await this.warehousesService.assertActiveWarehouse(voucher.warehouse_code, manager);
      }

      if (dto.effective_date !== undefined) {
        voucher.effective_date = this.normalizeDate(dto.effective_date);
      }

      if (dto.import_batch_key !== undefined) {
        const nextBatchKey = dto.import_batch_key ? dto.import_batch_key.trim() : null;
        if (nextBatchKey) {
          const dup = await vRepo.findOne({ where: { import_batch_key: nextBatchKey } });
          if (dup && dup.id !== voucher.id) {
            throw new ConflictException(`Khóa lần nhập "${nextBatchKey}" đã tồn tại (${dup.code})`);
          }
        }
        voucher.import_batch_key = nextBatchKey;
      }

      if (dto.note !== undefined) {
        voucher.note = dto.note ? dto.note.trim() : null;
      }
      voucher.updated_by = actorName;

      await vRepo.save(voucher);

      if (dto.items !== undefined) {
        const normalizedItems = await this.normalizeAndValidateItems(
          voucher.warehouse_code,
          dto.items,
          manager,
        );
        await itemRepo.delete({ voucher_id: voucher.id });
        const itemEntities = normalizedItems.map((item) =>
          itemRepo.create({
            ...item,
            voucher_id: voucher.id,
          }),
        );
        await itemRepo.save(itemEntities);
      }

      return vRepo.findOneOrFail({
        where: { id: voucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });
  }

  async deleteDraft(id: number): Promise<{ success: boolean; message: string }> {
    const voucher = await this.voucherRepo.findOne({ where: { id } });
    if (!voucher) {
      throw new NotFoundException('Phiếu kho không tồn tại');
    }
    if (voucher.status !== InventoryVoucherStatus.DRAFT) {
      throw new BadRequestException(
        'Không thể xóa phiếu đã chốt — vui lòng lập phiếu điều chỉnh có kiểm soát',
      );
    }
    await this.voucherRepo.delete(id);
    return { success: true, message: `Đã xóa phiếu nháp ${voucher.code}` };
  }

  private async buildReconciliationForLines(
    status: string,
    lines: ReconciliationLineInput[],
    manager?: EntityManager,
  ): Promise<OpeningReconciliationResult> {
    if (lines.length === 0) {
      return computeOpeningReconciliation({
        status,
        lines: [],
        warehouseStockMap: new Map(),
        masterStockMap: new Map(),
        historyCountMap: new Map(),
        warehouseMap: new Map(),
      });
    }

    const whRepo = manager ? manager.getRepository(Warehouse) : this.warehouseRepo;
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;

    const whCodes = Array.from(new Set(lines.map((l) => l.warehouse_code)));
    const productIds = Array.from(
      new Set(lines.filter((l) => l.item_type === 'PRODUCT').map((l) => Number(l.item_id))),
    );
    const materialIds = Array.from(
      new Set(lines.filter((l) => l.item_type === 'MATERIAL').map((l) => Number(l.item_id))),
    );

    const [warehouses, stocks, products, materials] = await Promise.all([
      whCodes.length > 0 ? whRepo.find({ where: { code: In(whCodes) } }) : Promise.resolve([]),
      whCodes.length > 0 ? stockRepo.find({ where: { warehouse_code: In(whCodes) } }) : Promise.resolve([]),
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
    ]);

    const historyRows =
      whCodes.length > 0
        ? await historyRepo.find({ where: { warehouse: In(whCodes) } })
        : [];

    const warehouseMap = new Map<string, { name: string; is_active: boolean }>(
      warehouses.map((w) => [w.code, { name: w.name, is_active: w.is_active }]),
    );

    const warehouseStockMap = new Map<string, number>();
    for (const s of stocks) {
      warehouseStockMap.set(
        buildStockKey(s.warehouse_code, s.item_type, s.item_id),
        Number(s.quantity || 0),
      );
    }

    const masterStockMap = new Map<
      string,
      { code: string; name: string; unit: string; quantity_in_stock: number }
    >();
    for (const p of products) {
      masterStockMap.set(buildMasterKey('PRODUCT', p.id), {
        code: p.sku,
        name: p.name,
        unit: p.unit || '',
        quantity_in_stock: Number(p.quantity_in_stock || 0),
      });
    }
    for (const m of materials) {
      masterStockMap.set(buildMasterKey('MATERIAL', m.id), {
        code: m.code,
        name: m.name,
        unit: m.unit || '',
        quantity_in_stock: Number(m.quantity_in_stock || 0),
      });
    }

    const historyCountMap = new Map<string, number>();
    for (const h of historyRows) {
      const key = buildStockKey(h.warehouse, h.item_type, h.item_id);
      historyCountMap.set(key, (historyCountMap.get(key) || 0) + 1);
    }

    return computeOpeningReconciliation({
      status,
      lines,
      warehouseStockMap,
      masterStockMap,
      historyCountMap,
      warehouseMap,
    });
  }

  async previewSavedVoucher(id: number): Promise<{
    voucher: InventoryVoucher;
    reconciliation: OpeningReconciliationResult;
  }> {
    const voucher = await this.getById(id);
    const lines: ReconciliationLineInput[] = (voucher.items || []).map((item) => ({
      warehouse_code: item.warehouse_code || voucher.warehouse_code,
      item_type: item.item_type,
      item_id: item.item_id,
      item_code: item.item_code,
      item_name: item.item_name,
      unit: item.unit,
      quantity: Number(item.quantity || 0),
      unit_cost: Number(item.unit_cost || 0),
      book_quantity: item.book_quantity,
      note: item.note,
    }));

    const reconciliation = await this.buildReconciliationForLines(voucher.status, lines);
    return { voucher, reconciliation };
  }

  async previewDraftPayload(dto: {
    warehouse_code: string;
    items: VoucherItemInput[];
  }): Promise<OpeningReconciliationResult> {
    const headerWh = (dto.warehouse_code || '').trim();
    if (!headerWh) {
      throw new BadRequestException('Chưa chọn kho');
    }

    const lines: ReconciliationLineInput[] = (dto.items || []).map((item) => ({
      warehouse_code: (item.warehouse_code || headerWh).trim(),
      item_type: item.item_type,
      item_id: Number(item.item_id),
      quantity: Number(item.quantity || 0),
      unit_cost: Number(item.unit_cost || 0),
      note: item.note ?? null,
    }));

    return this.buildReconciliationForLines(InventoryVoucherStatus.DRAFT, lines);
  }

  /**
   * Chốt nguyên tử phiếu tồn đầu kỳ (INV-004):
   * - Khoá dòng phiếu ở trạng thái DRAFT (chặn chốt hai lần)
   * - Khoá master item & kiểm tra StockHistory + InventoryStock cho từng (kho, SKU/NPL)
   * - Nếu có bất kỳ dòng nào đã phát sinh giao dịch hoặc trùng, rollback toàn bộ
   * - Ghi StockHistory loại 'OPENING' + reference_code = mã phiếu
   */
  async post(
    id: number,
    actor: VoucherActor = {},
  ): Promise<{
    message: string;
    voucher: InventoryVoucher;
    reconciliation: OpeningReconciliationResult;
  }> {
    const actorName = actor.name || 'System';

    const postedVoucher = await this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);
      const stockRepo = manager.getRepository(InventoryStock);
      const historyRepo = manager.getRepository(StockHistory);
      const productRepo = manager.getRepository(Product);
      const materialRepo = manager.getRepository(Material);

      // 1. Pessimistic write lock on voucher row (no relations so PostgreSQL FOR UPDATE works safely)
      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.voucher_type !== InventoryVoucherType.OPENING) {
        throw new BadRequestException('Phiếu này không phải phiếu tồn đầu kỳ');
      }
      if (voucher.status === InventoryVoucherStatus.POSTED) {
        throw new ConflictException(
          `Phiếu ${voucher.code} đã được chốt trước đó, không thể chốt hai lần`,
        );
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException(
          `Không thể chốt phiếu ở trạng thái ${voucher.status}`,
        );
      }

      await this.warehousesService.assertActiveWarehouse(voucher.warehouse_code, manager);

      // 2. Load items deterministically to prevent lock-order deadlocks
      const items = await itemRepo.find({
        where: { voucher_id: voucher.id },
        order: {
          warehouse_code: 'ASC',
          item_type: 'ASC',
          item_id: 'ASC',
        },
      });
      if (!items || items.length === 0) {
        throw new BadRequestException('Phiếu tồn đầu kỳ chưa có dòng hàng hóa nào');
      }

      const seenLineKeys = new Set<string>();
      const checkedWh = new Set<string>([voucher.warehouse_code]);

      for (const item of items) {
        const lineWh = (item.warehouse_code || voucher.warehouse_code).trim();
        if (!checkedWh.has(lineWh)) {
          await this.warehousesService.assertActiveWarehouse(lineWh, manager);
          checkedWh.add(lineWh);
        }

        const key = buildStockKey(lineWh, item.item_type, item.item_id);
        if (seenLineKeys.has(key)) {
          throw new BadRequestException(
            `Phiếu có dòng trùng tại kho ${lineWh} (${item.item_type} #${item.item_id})`,
          );
        }
        seenLineKeys.add(key);

        const qty = Number(item.quantity);
        const unitCost = Number(item.unit_cost || 0);
        if (!Number.isFinite(qty) || qty < 0) {
          throw new BadRequestException(
            `Số lượng không hợp lệ tại dòng ${item.item_code || item.item_id}`,
          );
        }
        if (!Number.isFinite(unitCost) || unitCost < 0) {
          throw new BadRequestException(
            `Đơn giá vốn không hợp lệ tại dòng ${item.item_code || item.item_id}`,
          );
        }

        // 3. Serialize concurrent opening-stock posts on the same master item
        let masterCode = item.item_code || `#${item.item_id}`;
        if (item.item_type === 'PRODUCT') {
          const prod = await productRepo.findOne({
            where: { id: item.item_id },
            lock: { mode: 'pessimistic_write' },
          });
          if (!prod) {
            throw new BadRequestException(`Sản phẩm #${item.item_id} không tồn tại`);
          }
          masterCode = prod.sku;
        } else {
          const mat = await materialRepo.findOne({
            where: { id: item.item_id },
            lock: { mode: 'pessimistic_write' },
          });
          if (!mat) {
            throw new BadRequestException(`Nguyên phụ liệu #${item.item_id} không tồn tại`);
          }
          masterCode = mat.code;
        }

        // 4. Q4 Guard: Reject if StockHistory or non-zero InventoryStock already exists for (warehouse, item)
        const historyCount = await historyRepo.count({
          where: {
            warehouse: lineWh,
            item_type: item.item_type,
            item_id: item.item_id,
          },
        });
        if (historyCount > 0) {
          throw new ConflictException(
            `Mã hàng ${masterCode} tại kho ${lineWh} đã phát sinh giao dịch (StockHistory), không thể chốt tồn đầu kỳ — vui lòng lập phiếu điều chỉnh`,
          );
        }

        const existingStock = await stockRepo.findOne({
          where: {
            item_type: item.item_type,
            item_id: item.item_id,
            warehouse_code: lineWh,
          },
          lock: { mode: 'pessimistic_write' },
        });
        if (existingStock && Number(existingStock.quantity) !== 0) {
          throw new ConflictException(
            `Mã hàng ${masterCode} tại kho ${lineWh} đang có tồn kho (${existingStock.quantity}), không thể chốt tồn đầu kỳ — vui lòng lập phiếu điều chỉnh`,
          );
        }

        item.book_quantity = existingStock ? Number(existingStock.quantity) : 0;

        // 5. Post atomic opening balance through InventoryService.adjustStock within transaction
        const noteText = item.note
          ? `Tồn đầu kỳ (${voucher.effective_date}): ${item.note}`
          : `Tồn đầu kỳ ngày hiệu lực ${voucher.effective_date}`;

        await this.inventoryService.adjustStock(
          'OPENING',
          item.item_type,
          item.item_id,
          qty,
          voucher.code,
          noteText,
          lineWh,
          actorName,
          manager,
        );
      }

      await itemRepo.save(items);

      voucher.status = InventoryVoucherStatus.POSTED;
      voucher.posted_by = actorName;
      voucher.posted_by_id = actor.id ?? null;
      voucher.posted_at = new Date();
      voucher.updated_by = actorName;
      await vRepo.save(voucher);

      return vRepo.findOneOrFail({
        where: { id: voucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });

    const preview = await this.previewSavedVoucher(postedVoucher.id);
    return {
      message: `Đã chốt phiếu tồn đầu kỳ ${postedVoucher.code} thành công`,
      voucher: postedVoucher,
      reconciliation: preview.reconciliation,
    };
  }
}
