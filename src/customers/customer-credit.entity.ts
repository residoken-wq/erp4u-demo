import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { Customer } from './customer.entity';

export enum CreditTransactionType {
    ADD = 'ADD',        // Khi khách trả dư -> Tăng credit
    USE = 'USE',        // Khi dùng credit để cấn trừ -> Giảm credit
    REFUND = 'REFUND'   // Trả lại tiền dư cho khách -> Giảm credit
}

@Entity('customer_credits')
@Index('IDX_customer_credits_sales_order', ['sales_order_id'])
@Index('IDX_customer_credits_transaction', ['transaction_id'])
@Index('IDX_customer_credits_reversed', ['reversed_credit_id'])
@Index('UQ_customer_credits_customer_idempotency', ['customer_id', 'idempotency_key'], {
    unique: true, where: '"idempotency_key" IS NOT NULL',
})
export class CustomerCredit {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => Customer, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'customer_id' })
    customer: Customer;

    @Column({ name: 'customer_id' })
    customer_id: number;

    @Column({ type: 'enum', enum: CreditTransactionType })
    type: CreditTransactionType;

    @Column('decimal', { precision: 15, scale: 2 })
    amount: number;

    @Column('text', { nullable: true })
    note: string;

    @Column({ nullable: true })
    reference_code: string; // VD: SO-1234 (đơn hàng tạo ra credit hoặc đơn hàng dùng credit)

    @CreateDateColumn()
    created_at: Date;

    @ManyToOne('SalesOrder', { nullable: true, onDelete: 'SET NULL' })
    @JoinColumn({ name: 'sales_order_id', foreignKeyConstraintName: 'FK_customer_credits_sales_order' })
    sales_order: { id: number } | null;

    @Column({ nullable: true })
    sales_order_id: number | null;

    @ManyToOne('Transaction', { nullable: true, onDelete: 'SET NULL' })
    @JoinColumn({ name: 'transaction_id', foreignKeyConstraintName: 'FK_customer_credits_transaction' })
    transaction: { id: number } | null;

    @Column({ nullable: true })
    transaction_id: number | null;

    @ManyToOne(() => CustomerCredit, { nullable: true, onDelete: 'SET NULL' })
    @JoinColumn({ name: 'reversed_credit_id', foreignKeyConstraintName: 'FK_customer_credits_reversed' })
    reversed_credit: CustomerCredit | null;

    @Column({ nullable: true })
    reversed_credit_id: number | null;

    @Column({ type: 'varchar', length: 128, nullable: true })
    idempotency_key: string | null;

    @Column({ type: 'varchar', length: 120, nullable: true })
    created_by: string | null;

    @Column({ type: 'varchar', length: 64, nullable: true })
    idempotency_fingerprint: string | null;
}
