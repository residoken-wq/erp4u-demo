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

  async findByCode(code: string, manager?: EntityManager): Promise<Warehouse | null> {
    const repo = manager ? manager.getRepository(Warehouse) : this.warehouseRepo;
    return repo.findOne({ where: { code: code.trim() } });
  }

  async assertActiveWarehouse(code: string, manager?: EntityManager): Promise<Warehouse> {
    if (!code || typeof code !== 'string' || !code.trim()) {
      throw new BadRequestException('Chưa chọn kho');
    }
    const normalized = code.trim();
    const wh = await this.findByCode(normalized, manager);
    if (!wh) {
      throw new BadRequestException(`Kho "${normalized}" không tồn tại trong danh mục`);
    }
    if (!wh.is_active) {
      throw new BadRequestException(`Kho "${wh.name}" (${wh.code}) đã ngừng hoạt động`);
    }
    return wh;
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

  async update(id: number, dto: UpdateWarehouseDto, actor: string = 'System'): Promise<Warehouse> {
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

    if (dto.allowed_types !== undefined) {
      existing.allowed_types = this.normalizeAllowedTypes(dto.allowed_types);
    }

    if (dto.color !== undefined) {
      existing.color = dto.color ? dto.color.trim() : null;
    }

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
    return this.warehouseRepo.save(existing);
  }

  async remove(id: number): Promise<{ success: boolean; message: string }> {
    const existing = await this.findOne(id);

    if (existing.is_system) {
      throw new BadRequestException('Kho hệ thống được bảo vệ, không thể xóa');
    }

    const [stockCount, historyCount, voucherCount] = await Promise.all([
      this.stockRepo.count({ where: { warehouse_code: existing.code } }),
      this.historyRepo.count({ where: { warehouse: existing.code } }),
      this.voucherRepo.count({ where: { warehouse_code: existing.code } }),
    ]);

    if (stockCount > 0 || historyCount > 0 || voucherCount > 0) {
      throw new BadRequestException(
        'Kho đã phát sinh tồn kho, lịch sử giao dịch hoặc chứng từ — vui lòng ngừng sử dụng thay vì xóa',
      );
    }

    await this.warehouseRepo.delete(id);
    return { success: true, message: `Đã xóa kho ${existing.code}` };
  }
}
