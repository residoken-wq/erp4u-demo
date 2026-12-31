import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, OneToMany, Check } from 'typeorm';
import { SupplierMaterial } from '../suppliers/supplier-material.entity';

@Entity('materials')
@Check('CHK_materials_min_stock', '"min_stock" >= 0')
export class Material {
  @PrimaryGeneratedColumn() id: number;
  @Column({ unique: true }) code: string;
  @Column() name: string;
  @Column({ nullable: true }) category: string;
  @Column({ nullable: true }) material_type: string;
  @Column() unit: string; 
  @Column({ nullable: true }) purchase_unit: string;
  @Column('decimal', { precision: 10, scale: 4, default: 1 }) conversion_factor: number;
  @Column('decimal', { precision: 15, scale: 2, default: 0 }) cost_per_unit: number; 
  @Column('decimal', { precision: 15, scale: 2, default: 0 }) quantity_in_stock: number;
  @Column({ nullable: true }) supplier_name: string;

  // --- MỚI: GIÁ VỐN TÍNH BOM (Auto update) ---
  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  cost_price: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  reserved_stock: number;

  @OneToMany(() => SupplierMaterial, (sm) => sm.material)
  supplier_prices: SupplierMaterial[];

  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;

  // DEL-SOFT: ngừng sử dụng thay vì xoá khi đã phát sinh chứng từ
  @Column({ default: true })
  is_active: boolean;

  // Mức tồn tối thiểu: NULL = không theo dõi, 0 = chỉ báo khi hết.
  @Column('decimal', { precision: 15, scale: 2, nullable: true })
  min_stock: number | null;
}