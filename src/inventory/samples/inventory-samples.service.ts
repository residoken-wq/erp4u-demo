import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { SampleTransaction, SampleTransactionStatus, SampleTransactionType } from './sample-transaction.entity';
import { SampleTransactionItem } from './sample-transaction-item.entity';
import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { lockMastersInOrder, lockStocksInOrder, lockWarehousesInOrder } from '../inventory-lock.helper';
import { dateBoundsVN, dayBoundsVN } from '../../common/business-date';

export const SAMPLE_TX_LIMIT = 500;

@Injectable()
export class InventorySamplesService {
    constructor(
        @InjectRepository(SampleTransaction)
        private txRepo: Repository<SampleTransaction>,
        @InjectRepository(SampleTransactionItem)
        private itemRepo: Repository<SampleTransactionItem>,
        @InjectRepository(InventoryStock)
        private stockRepo: Repository<InventoryStock>,
        private inventoryService: InventoryService
    ) {}

    private assertPositiveQuantity(value: unknown): number {
        if (
            value === null ||
            value === undefined ||
            typeof value === 'boolean' ||
            (typeof value === 'string' && value.trim() === '')
        ) {
            throw new BadRequestException('Số lượng sản phẩm phải là số dương lớn hơn 0');
        }
        const qty = Number(value);
        if (!Number.isFinite(qty) || qty <= 0) {
            throw new BadRequestException('Số lượng sản phẩm phải là số dương lớn hơn 0');
        }
        return qty;
    }

    async createTransaction(data: {
        type: SampleTransactionType;
        reference_type?: string;
        reference_id?: number;
        customer_id?: number;
        deposit_amount?: number;
        note?: string;
        created_by?: string;
        receiver_name?: string;
        receiver_phone?: string;
        receiver_address?: string;
        items: { product_id: number; quantity: number; note?: string }[];
    }, options?: { manager: EntityManager; code: string }) {
        if (!data.items || data.items.length === 0) {
            throw new BadRequestException('Vui lòng chọn ít nhất 1 sản phẩm');
        }
        for (const item of data.items) {
            this.assertPositiveQuantity(item?.quantity);
        }

        const prefix = data.type === SampleTransactionType.IMPORT ? 'NHM' : 'XHM';
        const code = options?.code ?? `${prefix}-${Date.now().toString().slice(-6)}`;
        const txRepo = options?.manager.getRepository(SampleTransaction) ?? this.txRepo;
        const itemRepo = options?.manager.getRepository(SampleTransactionItem) ?? this.itemRepo;

        const tx = txRepo.create({
            code,
            type: data.type,
            reference_type: data.reference_type,
            reference_id: data.reference_id,
            customer_id: data.customer_id,
            deposit_amount: data.deposit_amount || 0,
            note: data.note,
            receiver_name: data.receiver_name,
            receiver_phone: data.receiver_phone,
            receiver_address: data.receiver_address,
            status: SampleTransactionStatus.DRAFT,
            created_by: data.created_by
        });

        await txRepo.save(tx);

        for (const item of data.items) {
            const txItem = itemRepo.create({
                transaction_id: tx.id,
                product_id: item.product_id,
                quantity: item.quantity,
                note: item.note
            });
            await itemRepo.save(txItem);
        }

        return this.getTransaction(tx.id, options?.manager);
    }

    async updateTransaction(id: number, data: {
        type?: SampleTransactionType;
        reference_type?: string;
        reference_id?: number;
        customer_id?: number;
        deposit_amount?: number;
        note?: string;
        receiver_name?: string;
        receiver_phone?: string;
        receiver_address?: string;
        items?: { product_id: number; quantity: number; note?: string }[];
    }) {
        const tx = await this.txRepo.findOne({ where: { id }, relations: ['items'] });
        if (!tx) throw new BadRequestException('Phiếu không tồn tại');
        if (tx.status !== SampleTransactionStatus.DRAFT) {
            throw new BadRequestException('Chỉ có thể sửa phiếu ở trạng thái Nháp (DRAFT)');
        }

        if (data.items) {
            if (data.items.length === 0) {
                throw new BadRequestException('Vui lòng chọn ít nhất 1 sản phẩm');
            }
            for (const item of data.items) {
                this.assertPositiveQuantity(item?.quantity);
            }
        }

        if (data.type !== undefined) tx.type = data.type;
        if (data.reference_type !== undefined) tx.reference_type = data.reference_type;
        if (data.reference_id !== undefined) tx.reference_id = data.reference_id;
        if (data.customer_id !== undefined) tx.customer_id = data.customer_id;
        if (data.deposit_amount !== undefined) tx.deposit_amount = data.deposit_amount;
        if (data.note !== undefined) tx.note = data.note;
        if (data.receiver_name !== undefined) tx.receiver_name = data.receiver_name;
        if (data.receiver_phone !== undefined) tx.receiver_phone = data.receiver_phone;
        if (data.receiver_address !== undefined) tx.receiver_address = data.receiver_address;

        await this.txRepo.save(tx);

        if (data.items) {
            // Remove old items
            await this.itemRepo.delete({ transaction_id: id });
            
            // Add new items
            for (const item of data.items) {
                const txItem = this.itemRepo.create({
                    transaction_id: tx.id,
                    product_id: item.product_id,
                    quantity: Number(item.quantity),
                    note: item.note
                });
                await this.itemRepo.save(txItem);
            }
        }

        return this.getTransaction(tx.id);
    }

    async getTransactions(filters?: { from?: string; to?: string }) {
        const from = filters?.from?.trim() || undefined;
        const to = filters?.to?.trim() || undefined;
        let fromStart: Date | undefined;
        let toEnd: Date | undefined;

        try {
            if (from && to) {
                const bounds = dateBoundsVN(from, to);
                fromStart = bounds.start;
                toEnd = bounds.end;
            } else if (from) {
                fromStart = dayBoundsVN(from).start;
            } else if (to) {
                toEnd = dayBoundsVN(to).end;
            }
        } catch (err) {
            if (err instanceof RangeError) {
                throw new BadRequestException(
                    'Khoảng ngày không hợp lệ (định dạng YYYY-MM-DD, ngày bắt đầu <= ngày kết thúc)',
                );
            }
            throw err;
        }

        const query = this.txRepo
            .createQueryBuilder('tx')
            .leftJoinAndSelect('tx.items', 'items')
            .leftJoinAndSelect('items.product', 'product')
            .leftJoinAndSelect('tx.customer', 'customer')
            .orderBy('tx.created_at', 'DESC')
            .addOrderBy('tx.id', 'DESC')
            .take(SAMPLE_TX_LIMIT + 1);

        if (fromStart) {
            query.andWhere('tx.created_at >= :fromStart', { fromStart });
        }
        if (toEnd) {
            query.andWhere('tx.created_at <= :toEnd', { toEnd });
        }

        const rows = await query.getMany();
        const truncated = rows.length > SAMPLE_TX_LIMIT;
        const items = truncated ? rows.slice(0, SAMPLE_TX_LIMIT) : rows;
        return {
            items,
            truncated,
            limit: SAMPLE_TX_LIMIT,
        };
    }

    async getTransaction(id: number, manager?: EntityManager) {
        const repo = manager?.getRepository(SampleTransaction) ?? this.txRepo;
        return repo.findOne({
            where: { id },
            relations: ['items', 'items.product', 'customer']
        });
    }

    async confirmTransaction(id: number, manager?: EntityManager) {
        if (!manager && typeof this.txRepo?.manager?.transaction === 'function') {
            return this.txRepo.manager.transaction((txManager) => this.confirmTransaction(id, txManager));
        }

        const repo = manager?.getRepository(SampleTransaction) ?? this.txRepo;

        if (manager) {
            const lockedHeader = await repo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!lockedHeader) throw new BadRequestException('Phiếu không tồn tại');
            if (lockedHeader.status !== SampleTransactionStatus.DRAFT) {
                throw new BadRequestException('Phiếu đã được xử lý');
            }
        }

        const tx = await this.getTransaction(id, manager);
        if (!tx) throw new BadRequestException('Phiếu không tồn tại');
        if (tx.status !== SampleTransactionStatus.DRAFT) throw new BadRequestException('Phiếu đã được xử lý');

        const sortedItems = [...(tx.items || [])].sort(
            (a, b) => Number(a.product_id || 0) - Number(b.product_id || 0),
        );
        for (const item of sortedItems) {
            this.assertPositiveQuantity(item?.quantity);
        }

        if (manager && sortedItems.length > 0) {
            await lockWarehousesInOrder(['KHO_MAU'], manager);
            const productIds = sortedItems.map((it) => Number(it.product_id));
            await lockMastersInOrder(
                productIds.map((productId) => ({ itemType: 'PRODUCT' as const, itemId: productId })),
                manager,
            );
            await lockStocksInOrder(
                productIds.map((productId) => ({
                    warehouseCode: 'KHO_MAU',
                    itemType: 'PRODUCT' as const,
                    itemId: productId,
                })),
                manager,
            );
        }

        // Loop items and call adjustStock
        for (const item of sortedItems) {
            await this.inventoryService.adjustStock(
                tx.type,
                'PRODUCT', // Samples are usually finished products
                item.product_id,
                item.quantity,
                tx.code,
                tx.note || `Phiếu hàng mẫu ${tx.code}`,
                'KHO_MAU',
                'System',
                manager
            );
        }

        tx.status = SampleTransactionStatus.COMPLETED;
        await repo.save(tx);

        return { message: 'Xác nhận xử lý phiếu hàng mẫu thành công', transaction: tx };
    }

    async deleteTransaction(id: number) {
        const tx = await this.txRepo.findOne({ where: { id } });
        if (!tx) throw new BadRequestException('Phiếu không tồn tại');
        if (tx.status === SampleTransactionStatus.COMPLETED) {
            throw new BadRequestException('Không thể xóa phiếu đã hoàn thành');
        }
        await this.txRepo.delete(id);
        return { success: true, message: 'Đã xóa phiếu' };
    }

    async getSampleStocks() {
        // Find stock directly from InventoryStock filtered by KHO_MAU
        // Can join to Product to get details
        return this.stockRepo.find({
            where: { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT' },
            relations: [] // Custom mapping needed usually or generic joins
        });
        // Wait, standard ERP4U stocks are pulled and then mapped by frontend. 
        // We will just return the raw stock Repo entries. The main getStocks API of inventory returns all.
        // Frontend can map it out or we can return a formatted list.
        // Returning raw is consistent with backend.
    }
}
