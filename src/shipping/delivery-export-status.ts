import { Logger } from '@nestjs/common';
import { In, Repository } from 'typeorm';
import { EXPORTED_DELIVERY_STATUSES, isExportedDeliveryStatus } from '../sales/delivery-status';

// Kiểu tối thiểu của phiếu giao — không import entity gói SALES (module-boundaries).
export interface CarrierDeliveryRecord {
    id: number;
    status: string;
}

// Keep carrier metadata independent of the warehouse status, including when
// carrier requests and warehouse confirmation overlap.
export async function saveCarrierDelivery<T extends CarrierDeliveryRecord>(
    repo: Repository<T>,
    delivery: T,
    logger: Logger,
    reportedStatus?: 'SHIPPED' | 'DELIVERING' | 'DELIVERED' | 'COMPLETED',
) {
    const { status, ...metadata } = delivery;
    await repo.save(metadata as any);
    if (!reportedStatus) return;

    if (!isExportedDeliveryStatus(status)) {
        logger.warn(`Carrier reported ${reportedStatus} for delivery #${delivery.id} before warehouse export confirmation`);
        return;
    }

    const nextIndex = EXPORTED_DELIVERY_STATUSES.indexOf(reportedStatus);
    const earlierStatuses = EXPORTED_DELIVERY_STATUSES.slice(0, nextIndex);
    if (earlierStatuses.length > 0) {
        const result = await repo.update({ id: delivery.id, status: In(earlierStatuses) } as any, { status: reportedStatus } as any);
        if (result.affected) delivery.status = reportedStatus;
    }
}
