import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, ManyToOne, JoinColumn, Index, ForeignKey } from 'typeorm';
import { TransactionCategory } from './transaction-category.entity';
import { CustomerOpeningBalance } from '../customers/customer-opening-balance.entity';
import { CashAccount } from './entities/cash-account.entity';

@Entity('transactions')
@Index('IDX_transactions_cash_account_date', ['cash_account_id', 'date'])
@Index('UQ_transactions_client_request_id', ['client_request_id'], {
  unique: true,
  where: '"client_request_id" IS NOT NULL',
})
@Index('IDX_transactions_status_date', ['status', 'date'])
@Index('IDX_transactions_reference_code', ['reference_code'])
@Index('UQ_transactions_stocktake_voucher_type_code', ['stocktake_voucher_id', 'reference_type', 'reference_code'], {
  unique: true,
  where: '"stocktake_voucher_id" IS NOT NULL',
})
@ForeignKey('InventoryVoucher', ['stocktake_voucher_id'], ['id'], {
  name: 'FK_transactions_stocktake_voucher',
  onDelete: 'RESTRICT',
})
export class Transaction {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'date' })
  date: string; // Ngày ghi nhận giao dịch

  @Column()
  type: 'INCOME' | 'EXPENSE';

  @Column({ default: 'COMPLETED' })
  status: 'DRAFT' | 'COMPLETED' | 'CANCELLED';

  @Column('decimal', { precision: 15, scale: 2 })
  amount: number;

  @ManyToOne(() => TransactionCategory, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category: TransactionCategory;

  @Column({ nullable: true })
  category_id: number;

  @Column({ nullable: true })
  description: string;

  @Column('simple-json', { nullable: true })
  attachments: string[];

  @Column({ nullable: true })
  partner_name: string; // Khách hàng hoặc Nhà cung cấp

  // --- MỚI: LIÊN KẾT CHẶT VỚI SUPPLIER ---
  @Column({ nullable: true })
  supplier_id: number;

  @ManyToOne('Supplier', 'transactions', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'supplier_id' })
  supplier: any; // Dùng any hoặc import Supplier để tránh circular dependency nếu cần
  // ---------------------------------------

  // --- LIÊN KẾT TỰ ĐỘNG ---
  @Column({ nullable: true })
  reference_code: string; // Mã đơn hàng (PO-..., SO-...)

  @Column({ nullable: true })
  reference_type: string; // SALES, PURCHASE

  @Column({ nullable: true })
  project_id: number;

  @Column({ nullable: true })
  task_id: number;

  // --- MỚI: THÔNG TIN HÓA ĐƠN VAT ---
  @Column({ nullable: true })
  vat_invoice_code: string; // Số hóa đơn VAT

  @Column({ nullable: true })
  vat_invoice_url: string; // Link ảnh/file hóa đơn
  // ---------------------------------

  // --- MỚI: HẠCH TOÁN BÁO CÁO TÀI CHÍNH ---
  @Column({ default: false })
  is_accounting: boolean; // Đã hạch toán vào BCTC chưa?

  @Column({ nullable: true })
  accounting_invoice_code: string; // Mã hóa đơn (khi hạch toán)

  @Column({ nullable: true })
  accounting_note: string; // Ghi chú hạch toán
  // ----------------------------------------

  // --- MỚI: LƯU TRỮ PHÂN BỔ (CHO NHIỀU SO/PO) ---
  @Column('jsonb', { nullable: true })
  allocations: any; 
  // Ví dụ: [{ refCode: 'SO-001', amount: 5000 }, { refCode: 'SO-002', amount: 3000 }]
  // ----------------------------------------------

  @CreateDateColumn()
  created_at: Date;

  @ManyToOne(() => CashAccount, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'cash_account_id', foreignKeyConstraintName: 'FK_transactions_cash_account' })
  cash_account: CashAccount;

  @Column({ nullable: true })
  cash_account_id: number;

  @Column({ type: 'date', nullable: true })
  business_date: string | null;

  @ManyToOne('PosShift', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'pos_shift_id', foreignKeyConstraintName: 'FK_transactions_pos_shift' })
  pos_shift: any;

  @Index('IDX_transactions_pos_shift_id')
  @Column({ type: 'int', nullable: true })
  pos_shift_id: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_id: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_fingerprint: string | null;

  // Phương thức thanh toán của phiếu thu (CASH/BANK…); NULL với dữ liệu cũ.
  @Column({ type: 'varchar', nullable: true })
  payment_method: string | null;

  // Mã vận đơn của phiếu thu nháp đối soát COD (chống trùng webhook). NULL với phiếu thường/dữ liệu cũ.
  @Index('IDX_transactions_cod_tracking_code', { unique: true, where: 'cod_tracking_code IS NOT NULL' })
  @Column({ type: 'varchar', nullable: true })
  cod_tracking_code: string | null;

  @ManyToOne(() => CustomerOpeningBalance, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'customer_opening_balance_id', foreignKeyConstraintName: 'FK_transactions_customer_opening_balance' })
  customer_opening_balance: CustomerOpeningBalance | null;

  @Index('IDX_transactions_customer_opening_balance_id')
  @Column({ type: 'int', nullable: true })
  customer_opening_balance_id: number | null;

  @Column({ type: 'int', nullable: true })
  stocktake_voucher_id: number | null;

  @Column({ type: 'boolean', default: false })
  is_external_order: boolean;

  @Column({ type: 'text', nullable: true })
  payment_return_reason: string | null;
}
