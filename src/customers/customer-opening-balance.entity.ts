import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Customer } from './customer.entity';

/**
 * Công nợ phải thu đầu kỳ của khách hàng (khách chuyển từ hệ thống cũ sang).
 * Mỗi khách chỉ có tối đa 1 dòng (unique customer_id): nhập lại = sửa, không cộng dồn.
 * Phiếu thu liên kết với khoản đầu kỳ qua customer_opening_balance_id.
 */
@Entity('customer_opening_balances')
@Unique('UQ_customer_opening_balances_customer_id', ['customer_id'])
@Unique('UQ_customer_opening_balances_code', ['code'])
export class CustomerOpeningBalance {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_customer_opening_balances_id' })
  id: number;

  @Column({ type: 'int' })
  customer_id: number;

  @ManyToOne(() => Customer, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'FK_customer_opening_balances_customer' })
  customer: Customer;

  /** Mã khoản đầu kỳ, dùng làm mã tham chiếu khi lập phiếu thu (vd DKKH-12) */
  @Column({ type: 'varchar', length: 50 })
  code: string;

  @Column({ type: 'decimal', precision: 15, scale: 2 })
  amount: number;

  /** Ngày chuyển đổi (ngày chốt số dư đầu kỳ) */
  @Column({ type: 'date' })
  as_of_date: string;

  /** Chứng từ đối chiếu (biên bản xác nhận công nợ, số hoá đơn cũ...) */
  @Column({ type: 'varchar', length: 250, nullable: true })
  document: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  /** Khoá của lần ghi gần nhất, dùng để tương thích dữ liệu cũ */
  @Column({ type: 'varchar', length: 100, nullable: true })
  request_key: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  created_by: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  updated_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  /** Người xác nhận số đầu kỳ không gồm các đơn bán chưa thu đã có trong hệ thống */
  @Column({ type: 'varchar', length: 150, nullable: true })
  overlap_confirmed_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  overlap_confirmed_at: Date | null;
}
