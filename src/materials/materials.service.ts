import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Material } from './material.entity';
import { CatalogActor, removeCatalogRecord, setCatalogActive } from '../common/utils/catalog-delete.util';

@Injectable()
export class MaterialsService {
  constructor(
    @InjectRepository(Material)
    public materialRepo: Repository<Material>,
  ) {}

  async hasMaterials(): Promise<boolean> {
    return this.materialRepo.exists();
  }

  async findAll(options?: { includeInactive?: boolean }): Promise<Material[]> {
    // DEL-SOFT: mặc định ẩn nguyên phụ liệu đã ngừng sử dụng
    return this.materialRepo.find({
      where: options?.includeInactive ? {} : { is_active: true },
      order: { id: 'DESC' },
    });
  }

  async findOneByCode(code: string) {
    return this.materialRepo.findOne({ where: { code } });
  }

  // --- CRUD ---
  async create(data: Partial<Material>) {
    return this.materialRepo.save(data);
  }

  async update(id: number, data: Partial<Material>) {
    await this.materialRepo.update(id, data);
    return this.materialRepo.findOne({ where: { id } });
  }

  async remove(id: number, actor?: CatalogActor | null, reason?: string | null) {
    return removeCatalogRecord<Material>({
      repo: this.materialRepo,
      id: Number(id),
      module: 'INVENTORY',
      notFoundMessage: 'Nguyên phụ liệu không tồn tại',
      subject: (m) => `Nguyên phụ liệu ${m.code || `#${m.id}`}`,
      references: (m) => [
        { entity: 'StockHistory', where: { item_type: 'MATERIAL', item_id: m.id }, label: 'lịch sử tồn kho' },
        { entity: 'InventoryStock', where: { item_type: 'MATERIAL', item_id: m.id }, label: 'tồn kho' },
        { entity: 'InventoryVoucherItem', where: { item_type: 'MATERIAL', item_id: m.id }, label: 'phiếu kho' },
        { entity: 'PurchaseOrderItem', where: { material_id: m.id }, label: 'đơn mua hàng' },
        { entity: 'GoodsReceiptItem', where: { material_id: m.id }, label: 'phiếu nhập' },
        { entity: 'GoodsIssueItem', where: { material_id: m.id }, label: 'phiếu xuất' },
        { entity: 'BOM', where: { material_id: m.id }, label: 'định mức (BOM)' },
        { entity: 'ProductionOrderIssueAllocation', where: { material_id: m.id }, label: 'cấp phát sản xuất' },
      ],
      snapshot: (m) => ({ code: m.code }),
      actor,
      reason,
    });
  }

  async setActive(id: number, active: boolean, actor?: CatalogActor | null, reason?: string | null) {
    return setCatalogActive<Material>({
      repo: this.materialRepo,
      id: Number(id),
      active,
      module: 'INVENTORY',
      notFoundMessage: 'Nguyên phụ liệu không tồn tại',
      subject: (m) => `nguyên phụ liệu ${m.code || `#${m.id}`}`,
      actor,
      reason,
    });
  }

  // --- HAM BI THIEU (DA THEM LAI) ---
  async updatePriceAndStock(id: number, newPrice: number) {
     // Cap nhat gia von binh quan sau khi nhap hang
     return this.materialRepo.update(id, { cost_per_unit: newPrice });
  }
  // ----------------------------------
}
