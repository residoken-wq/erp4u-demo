import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  Warehouse,
  WarehouseItemType,
  WarehouseType,
} from './entities/warehouse.entity';
import { InventoryStock } from './inventory-stock.entity';
import { StockHistory } from './stock-history.entity';
import { InventoryVoucher } from './entities/inventory-voucher.entity';
import { InventoryVoucherItem } from './entities/inventory-voucher-item.entity';
import { lockWarehousesShared } from './inventory-lock.helper';
import { CatalogActor, findCatalogReferences, logCatalogAction } from '../common/utils/catalog-delete.util';

export interface CreateWarehouseDto {
  code: string;
  name: string;
  type?: string;
  allowed_types?: WarehouseItemType[];
  color?: string | null;
  is_active?: boolean;
  sort_order?: number;
  note?: string | null;
}

export interface UpdateWarehouseDto {
  code?: string;
  name?: string;
  type?: string;
  allowed_types?: WarehouseItemType[];
  color?: string | null;
  is_system?: boolean;
  is_active?: boolean;
  sort_order?: number;
  note?: string | null;
}

const VALID_WAREHOUSE_TYPES = new Set<string>(Object.values(WarehouseType));
const VALID_ITEM_TYPES = new Set<WarehouseItemType>(['PRODUCT', 'MATERIAL']);
const WAREHOUSE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;

@Injectable()
export class WarehousesService {
  constructor(
    @InjectRepository(Warehouse)
    private readonly warehouseRepo: Repository<Warehouse>,
    @InjectRepository(InventoryStock)
    private readonly stockRepo: Repository<InventoryStock>,
    @InjectRepository(StockHistory)
    private readonly historyRepo: Repository<StockHistory>,
    @InjectRepository(InventoryVoucher)
    private readonly voucherRepo: Repository<InventoryVoucher>,
  ) {}

  private normalizeAllowedTypes(input?: WarehouseItemType[]): WarehouseItemType[] {
    if (!input || !Array.isArray(input) || input.length === 0) {
      return ['PRODUCT', 'MATERIAL'];
    }
    const unique = Array.from(new Set(input)).filter((t) => VALID_ITEM_TYPES.has(t));
    if (unique.length === 0) {
      throw new BadRequestException('Loại hàng cho phép phải gồm PRODUCT hoặc MATERIAL');
    }
    return unique;
  }

  private validateType(type?: string): string {
    const resolved = (type || WarehouseType.GENERAL).trim().toUpperCase();
    if (!VALID_WAREHOUSE_TYPES.has(resolved)) {
      throw new BadRequestException(`Loại kho không hợp lệ: ${type}`);
    }
    return resolved;
  }

  async list(params?: {
    activeOnly?: boolean;
    includeSample?: boolean;
    q?: string;
  }): Promise<Warehouse[]> {
    const qb = this.warehouseRepo.createQueryBuilder('w');

    if (params?.activeOnly) {
      qb.andWhere('w.is_active = :active', { active: true });
    }
    if (params?.includeSample === false) {
      qb.andWhere('w.type != :sampleType', { sampleType: WarehouseType.SAMPLE });
    }
    if (params?.q && params.q.trim()) {
      qb.andWhere('(w.code ILIKE :q OR w.name ILIKE :q)', {
        q: `%${params.q.trim()}%`,
      });
    }

    qb.orderBy('w.is_system', 'DESC')
      .addOrderBy('w.sort_order', 'ASC')
      .addOrderBy('w.name', 'ASC');

    return qb.getMany();
  }

  async findOne(id: number): Promise<Warehouse> {
    const wh = await this.warehouseRepo.findOne({ where: { id } });
    if (!wh) {
      throw new NotFoundException('Kho không tồn tại');
    }
    return wh;
  }

  async findByCode(code: string, manager?: EntityManager, lock: boolean = false): Promise<Warehouse | null> {
    const repo = manager ? manager.getRepository(Warehouse) : this.warehouseRepo;
    return repo.findOne({
      where: { code: code.trim() },
      ...(manager && lock ? { lock: { mode: 'pessimistic_write' } } : {}),
    });
  }

  async assertActiveWarehouse(code: string, manager?: EntityManager): Promise<Warehouse> {
    if (!code || typeof code !== 'string' || !code.trim()) {
      throw new BadRequestException('Chưa chọn kho');
    }
    const normalized = code.trim();
    if (manager) {
      await lockWarehousesShared([normalized], manager);
    }
    const wh = await this.findByCode(normalized, manager);
    if (!wh) {
      throw new BadRequestException(`Kho "${normalized}" không tồn tại trong danh mục`);
    }
    if (!wh.is_active) {
      throw new BadRequestException(`Kho "${wh.name}" (${wh.code}) đã ngừng hoạt động`);
    }
    return wh;
  }

  assertWarehouseAllowsItemType(wh: Warehouse, itemType: WarehouseItemType): void {
    const allowed =
      Array.isArray(wh.allowed_types) && wh.allowed_types.length > 0
        ? wh.allowed_types
        : (['PRODUCT', 'MATERIAL'] as WarehouseItemType[]);
    if (!allowed.includes(itemType)) {
      const label = itemType === 'PRODUCT' ? 'Sản phẩm (PRODUCT)' : 'Nguyên phụ liệu (MATERIAL)';
      throw new BadRequestException(
        `Kho ${wh.code} (${wh.name}) không cho phép lưu trữ ${label}`,
      );
    }
  }

  async create(dto: CreateWarehouseDto, actor: string = 'System'): Promise<Warehouse> {
    const code = (dto.code || '').trim().toUpperCase();
    if (!WAREHOUSE_CODE_REGEX.test(code)) {
      throw new BadRequestException(
        'Mã kho phải từ 2-64 ký tự, bắt đầu bằng chữ/số và chỉ gồm A-Z, 0-9, _, -',
      );
    }

    const name = (dto.name || '').trim();
    if (!name) {
      throw new BadRequestException('Tên kho là bắt buộc');
    }

    const existing = await this.warehouseRepo.findOne({ where: { code } });
    if (existing) {
      throw new ConflictException(`Mã kho "${code}" đã tồn tại`);
    }

    const entity = this.warehouseRepo.create({
      code,
      name,
      type: this.validateType(dto.type),
      allowed_types: this.normalizeAllowedTypes(dto.allowed_types),
      color: dto.color ? dto.color.trim() : 'geekblue',
      is_system: false,
      is_active: dto.is_active !== undefined ? Boolean(dto.is_active) : true,
      sort_order: dto.sort_order !== undefined ? Number(dto.sort_order) : 100,
      note: dto.note ? dto.note.trim() : null,
      created_by: actor,
      updated_by: actor,
    });

    return this.warehouseRepo.save(entity);
  }

  async update(
    id: number,
    dto: UpdateWarehouseDto,
    actor: string = 'System',
    auditActor?: CatalogActor | null,
  ): Promise<Warehouse> {
    const existing = await this.findOne(id);

    if (dto.code !== undefined) {
      const normalizedCode = dto.code.trim().toUpperCase();
      if (normalizedCode !== existing.code) {
        throw new BadRequestException('Mã kho là bất biến, không thể thay đổi');
      }
    }

    if (existing.is_system) {
      if (dto.is_active === false) {
        throw new BadRequestException('Kho hệ thống được bảo vệ, không thể vô hiệu hóa');
      }
      if (dto.is_system === false) {
        throw new BadRequestException('Không thể gỡ đánh dấu kho hệ thống');
      }
      if (dto.type !== undefined && this.validateType(dto.type) !== existing.type) {
        throw new BadRequestException('Kho hệ thống được bảo vệ, không thể đổi loại kho');
      }
      if (dto.allowed_types !== undefined) {
        const nextAllowed = [...this.normalizeAllowedTypes(dto.allowed_types)].sort();
        const currAllowed = [...(Array.isArray(existing.allowed_types) ? existing.allowed_types : [])].sort();
        if (
          nextAllowed.length !== currAllowed.length ||
          nextAllowed.some((v, idx) => v !== currAllowed[idx])
        ) {
          throw new BadRequestException(
            'Kho hệ thống được bảo vệ, không thể đổi loại hàng cho phép',
          );
        }
      }
    }

    if (dto.name !== undefined) {
      const trimmedName = dto.name.trim();
      if (!trimmedName) {
        throw new BadRequestException('Tên kho không được để trống');
      }
      existing.name = trimmedName;
    }

    if (dto.type !== undefined && !existing.is_system) {
      existing.type = this.validateType(dto.type);
    }

    if (dto.allowed_types !== undefined && !existing.is_system) {
      existing.allowed_types = this.normalizeAllowedTypes(dto.allowed_types);
    }

    if (dto.color !== undefined) {
      existing.color = dto.color ? dto.color.trim() : null;
    }

    const activeChanged =
      dto.is_active !== undefined && !existing.is_system && Boolean(dto.is_active) !== Boolean(existing.is_active);
    if (dto.is_active !== undefined && !existing.is_system) {
      existing.is_active = Boolean(dto.is_active);
    }

    if (dto.sort_order !== undefined && Number.isFinite(Number(dto.sort_order))) {
      existing.sort_order = Number(dto.sort_order);
    }

    if (dto.note !== undefined) {
      existing.note = dto.note ? dto.note.trim() : null;
    }

    existing.updated_by = actor;
    const saved = await this.warehouseRepo.save(existing);
    if (activeChanged) {
      // DEL-SOFT: ghi nhật ký ngừng dùng / kích hoạt lại kho
      await logCatalogAction(this.warehouseRepo.manager, auditActor ?? { full_name: actor }, {
        action: existing.is_active ? 'REACTIVATE' : 'DEACTIVATE',
        module: 'INVENTORY',
        entityId: existing.id,
        description: `${existing.is_active ? 'Kích hoạt lại' : 'Ngừng sử dụng'} kho ${existing.code}`,
        reason: (dto as any)?.reason ?? null,
      });
    }
    return saved;
  }

  async remove(
    id: number,
    auditActor?: CatalogActor | null,
    reason?: string | null,
  ): Promise<{ success: boolean; message: string }> {
    return this.warehouseRepo.manager.transaction(async (manager) => {
      const whRepo = manager.getRepository(Warehouse);
      const stockRepo = manager.getRepository(InventoryStock);
      const historyRepo = manager.getRepository(StockHistory);
      const voucherRepo = manager.getRepository(InventoryVoucher);
      const voucherItemRepo = manager.getRepository(InventoryVoucherItem);

      const existing = await whRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existing) {
        throw new NotFoundException('Kho không tồn tại');
      }

      if (existing.is_system) {
        throw new BadRequestException('Kho hệ thống được bảo vệ, không thể xóa');
      }

      let completedOrderCount = 0;
      try {
        const prodRepo = manager.getRepository<any>('ProductionOrder');
        if (prodRepo && typeof prodRepo.count === 'function') {
          completedOrderCount = await prodRepo.count({
            where: { completed_warehouse_code: existing.code },
          });
        }
      } catch {
        completedOrderCount = 0;
      }

      const [stockCount, historyCount, voucherCount, voucherItemCount] = await Promise.all([
        stockRepo.count({ where: { warehouse_code: existing.code } }),
        historyRepo.count({ where: { warehouse: existing.code } }),
        voucherRepo.count({ where: { warehouse_code: existing.code } }),
        voucherItemRepo.count({ where: { warehouse_code: existing.code } }),
      ]);

      // Chứng từ trả hàng / phân bổ xuất bán ghi mã kho (đếm qua tên entity, module không bật thì bỏ qua)
      const documentRefs = await findCatalogReferences(manager, [
        { entity: 'PurchaseReturn', where: { warehouse_code: existing.code }, label: 'phiếu trả hàng NCC' },
        { entity: 'PurchaseReturnItem', where: { warehouse_code: existing.code }, label: 'phiếu trả hàng NCC' },
        { entity: 'SalesReturn', where: { target_warehouse_code: existing.code }, label: 'phiếu trả hàng' },
        { entity: 'SalesReturnItem', where: { target_warehouse_code: existing.code }, label: 'phiếu trả hàng' },
        { entity: 'SalesReturnStockLine', where: { target_warehouse_code: existing.code }, label: 'phiếu trả hàng' },
        { entity: 'SalesIssueAllocation', where: { warehouse_code: existing.code }, label: 'phân bổ xuất bán' },
      ]);

      if (
        stockCount > 0 ||
        historyCount > 0 ||
        voucherCount > 0 ||
        voucherItemCount > 0 ||
        completedOrderCount > 0 ||
        documentRefs.length > 0
      ) {
        throw new ConflictException({
          statusCode: 409,
          code: 'CATALOG_IN_USE',
          message: `Kho ${existing.code} đã phát sinh tồn kho, lịch sử giao dịch, chứng từ hoặc lệnh sản xuất nên không thể xoá. Hãy dùng "Ngừng sử dụng" để ẩn khỏi danh sách.`,
        });
      }

      await whRepo.delete(id);
      await logCatalogAction(manager, auditActor, {
        action: 'DELETE',
        module: 'INVENTORY',
        entityId: id,
        description: `Xoá kho ${existing.code}`,
        reason,
      });
      return { success: true, message: `Đã xóa kho ${existing.code}` };
    });
  }

  async resolveDefaultWarehouseCode(
    itemType: WarehouseItemType,
    productType?: string,
    manager?: EntityManager,
  ): Promise<string | null> {
    const isSemiFinished =
      itemType === 'PRODUCT' && String(productType || '').trim().toUpperCase() === 'SEMI_FINISHED';
    const preferredCode =
      itemType === 'MATERIAL' ? 'KHO_NPL' : isSemiFinished ? 'KHO_BTP' : 'KHO_TP';
    const preferredType =
      itemType === 'MATERIAL'
        ? WarehouseType.RAW_MATERIAL
        : isSemiFinished
          ? WarehouseType.SEMI_FINISHED
          : WarehouseType.FINISHED_GOODS;

    const isUsable = (wh: Warehouse | null | undefined): wh is Warehouse => {
      if (!wh || !wh.is_active) return false;
      const allowed =
        Array.isArray(wh.allowed_types) && wh.allowed_types.length > 0
          ? wh.allowed_types
          : (['PRODUCT', 'MATERIAL'] as WarehouseItemType[]);
      return allowed.includes(itemType);
    };

    const preferred = await this.findByCode(preferredCode, manager, Boolean(manager));
    if (isUsable(preferred)) {
      return preferred.code;
    }

    const whRepo = manager ? manager.getRepository(Warehouse) : this.warehouseRepo;
    const candidates = await whRepo.find({
      where: { is_active: true, type: preferredType },
      order: { is_system: 'DESC', sort_order: 'ASC', id: 'ASC' },
      ...(manager ? { lock: { mode: 'pessimistic_write' } } : {}),
    });
    const byType = candidates.find((w) => isUsable(w));
    return byType ? byType.code : null;
  }
}
