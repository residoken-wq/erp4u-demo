import { Check, Index, Entity, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn } from 'typeorm';
import { GoodsReceipt } from './goods-receipt.entity';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';

@Entity('goods_receipt_items')
@Check('CHK_goods_receipt_items_allocated', "\"allocated_quantity\" >= 0 AND \"allocated_quantity\" <= \"quantity\"")
@Index('IDX_goods_receipt_items_production_order_id', ['production_order_id'])
export class GoodsReceiptItem {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => GoodsReceipt, receipt => receipt.items, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'receipt_id' })
    receipt: GoodsReceipt;

    @Column()
    receipt_id: number;

    @ManyToOne(() => Material, { nullable: true })
    @JoinColumn({ name: 'material_id' })
    material: Material;

    @Column({ nullable: true })
    material_id: number;

    @ManyToOne(() => Product, { nullable: true })
    @JoinColumn({ name: 'product_id' })
    product: Product;

    @Column({ nullable: true })
    product_id: number;

    @ManyToOne(() => PurchaseOrderItem, { nullable: true })
    @JoinColumn({ name: 'po_item_id' })
    po_item: PurchaseOrderItem;

    @Column({ nullable: true })
    po_item_id: number;

    @Column('decimal', { precision: 15, scale: 2, default: 0 })
    quantity: number; // Quantity received

    @Column({ type: 'simple-json', nullable: true })
    packing_data: any;

    @Column({ type: 'jsonb', nullable: true })
    return_snapshot: {
        unit_price: number;
        vat_rate: number;
        product_id: number | null;
        components?: { child_product_id: number; quantity: number }[];
        /** PO gộp: số tiền đã chốt cho PO con của dòng này, ghi ở dòng đầu tiên của mỗi PO con. */
        child_payable_amount?: number;
    } | null;

    @Column({ type: 'integer', nullable: true })
    production_order_id: number | null;

    @Column('decimal', { precision: 15, scale: 2, default: 0 })
    allocated_quantity: number;

    @Column({ type: 'jsonb', nullable: true })
    receipt_cost_snapshot: { unit_price: number | null; shipping_fee: number } | null;
}
