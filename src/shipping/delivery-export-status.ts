import { Logger } from '@nestjs/common';
import { In, Repository } from 'typeorm';
import { EXPORTED_DELIVERY_STATUSES, isExportedDeliveryStatus } from '../sales/delivery-status';
import { SalesDelivery } from '../sales/sales-delivery.entity';

// Keep carrier metadata independent of the warehouse status, including when
// carrier requests and warehouse confirmation overlap.
export async function saveCarrierDelivery(
    repo: Repository<SalesDelivery>,
    delivery: SalesDelivery,
    logger: Logger,
    reportedStatus?: 'SHIPPED' | 'DELIVERING' | 'DELIVERED' | 'COMPLETED',
) {
    const { status, ...metadata } = delivery;
    await repo.save(metadata);
    if (!reportedStatus) return;

    if (!isExportedDeliveryStatus(status)) {
        logger.warn(`Carrier reported ${reportedStatus} for delivery #${delivery.id} before warehouse export confirmation`);
        return;
    }

    const nextIndex = EXPORTED_DELIVERY_STATUSES.indexOf(reportedStatus);
    const earlierStatuses = EXPORTED_DELIVERY_STATUSES.slice(0, nextIndex);
    if (earlierStatuses.length > 0) {
        const result = await repo.update({ id: delivery.id, status: In(earlierStatuses) }, { status: reportedStatus });
        if (result.affected) delivery.status = reportedStatus;
    }
}
