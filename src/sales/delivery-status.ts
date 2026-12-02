export const EXPORTED_DELIVERY_STATUSES = ['SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED'] as const;
export const UNEXPORTED_DELIVERY_STATUSES = ['DRAFT', 'PENDING_EXPORT'] as const;

export function isExportedDeliveryStatus(status: string): boolean {
  return EXPORTED_DELIVERY_STATUSES.some(exported => exported === status);
}
