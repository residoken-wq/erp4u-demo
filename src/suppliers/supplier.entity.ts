import { EncryptionTransformer } from '../common/encryption/encryption.transformer';
import { Check, Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, OneToMany, UpdateDateColumn } from 'typeorm';
import { SupplierMaterial } from './supplier-material.entity';
import { SupplierContact } from './supplier-contact.entity';
import { ProductRouting } from '../products/product-routing.entity'; // Import

export enum SupplierType {
  MATERIAL = 'MATERIAL',
  PROCESSING = 'PROCESSING',
  MIX = 'MIX',
  SERVICE = 'SERVICE',
  LOGISTICS = 'LOGISTICS',
  OTHER = 'OTHER'
}

@Entity('suppliers')
@Check('CHK_suppliers_credit_balance_nonneg', `"credit_balance" >= 0`)
export class Supplier {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ generated: 'uuid', nullable: true })
  uuid: string;

  @Column({ unique: true })
  code: string;

  @Column()
  name: string;

  @Column('decimal', { default: 0 })
  debt: number;

  @Column({ type: 'enum', enum: SupplierType, default: SupplierType.MATERIAL })
  type: SupplierType;

  @Column({ type: 'text', nullable: true, transformer: new EncryptionTransformer() }) tax_code: string;
  @Column({ type: 'text', nullable: true, transformer: new EncryptionTransformer() }) legal_name: string;
  @Column({ nullable: true }) vat_address: string;
  @Column({ type: 'text', nullable: true, transformer: new EncryptionTransformer() }) phone: string;
  @Column({ type: 'text', nullable: true, transformer: new EncryptionTransformer() }) email: string;
  @Column({ nullable: true }) address: string;
  @Column('text', { nullable: true }) note: string;

  // --- MỚI: TEMPLATE PO ---
  @Column('text', { nullable: true }) po_template: string;

  @OneToMany(() => SupplierContact, (c) => c.supplier, { cascade: true })
  contacts: SupplierContact[];

  @OneToMany(() => SupplierMaterial, (sm) => sm.supplier)
  price_list: SupplierMaterial[];

  // --- FIX: THÊM DÒNG NÀY ĐỂ HẾT LỖI CRASH ---
  @OneToMany(() => ProductRouting, (routing) => routing.supplier)
  routings: ProductRouting[];

  // --- MỚI: TRANSACTIONS HISTORY ---
  @OneToMany('Transaction', (t: any) => t.supplier)
  transactions: any[];
  // -------------------------------

  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  credit_balance: number;

  // DEL-SOFT: ngừng sử dụng thay vì xoá khi đã phát sinh chứng từ
  @Column({ default: true })
  is_active: boolean;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  portal_issued_at: Date;
}
