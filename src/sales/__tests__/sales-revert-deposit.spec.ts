import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesDelivery } from '../sales-delivery.entity';
import { Transaction } from '../../finance/transaction.entity';

describe('SalesService.revertOrderDeposit', () => {
  let service: any;
  let order: any;
  let orders: any;
  let receipts: any;
  let deliveries: any;
  let checkReceiptPeriods: jest.Mock;

  beforeEach(() => {
    order = { id: 5, order_code: 'SO-TEST-01', status: SalesOrderStatus.DEPOSITED, total_amount: 1000, paid_amount: 300 };
    orders = { findOne: jest.fn(async () => order), save: jest.fn(async (o) => o) };
    receipts = { find: jest.fn().mockResolvedValue([]), save: jest.fn(), delete: jest.fn(), update: jest.fn() };
    deliveries = { count: jest.fn().mockResolvedValue(0) };
    const repositories = new Map<any, any>([[SalesOrder, orders], [SalesDelivery, deliveries], [Transaction, receipts]]);
    const manager = { getRepository: jest.fn((entity: any) => repositories.get(entity)) };
    service = Object.create(SalesService.prototype);
    service.orderRepo = orders;
    service.transRepo = receipts;
    checkReceiptPeriods = jest.fn().mockResolvedValue(undefined);
    service.accountingPeriodService = { preparePeriodReadCheck: jest.fn().mockResolvedValue(checkReceiptPeriods) };
    service.logger = { error: jest.fn() };
    service.dataSource = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    service.systemService = { logAction: jest.fn().mockResolvedValue({}) };
    service.applyChecklistStage = jest.fn().mockResolvedValue(undefined);
  });

  it('requires a reason', async () => {
    await expect(service.revertOrderDeposit(5, ' ', { id: 1 })).rejects.toThrow(BadRequestException);
    expect(orders.save).not.toHaveBeenCalled();
  });

  it('moves DEPOSITED back to SO_PENDING and logs actor and reason', async () => {
    const saved = await service.revertOrderDeposit(5, 'Khách đổi mẫu', { id: 1, username: 'test.user01' });
    expect(saved.status).toBe(SalesOrderStatus.SO_PENDING);
    expect(service.systemService.logAction).toHaveBeenCalledWith(
      'SALES', 'REVERT_STATUS', expect.stringContaining('Khách đổi mẫu'), 1, 'test.user01', 'SO-TEST-01',
      expect.objectContaining({ from: SalesOrderStatus.DEPOSITED, to: SalesOrderStatus.SO_PENDING, reason: 'Khách đổi mẫu' }),
      undefined, undefined, expect.anything(),
    );
    expect(service.applyChecklistStage).toHaveBeenCalledWith(5, SalesOrderStatus.SO_PENDING, expect.anything());
  });

  it.each([
    ['phiếu xuất kho', () => deliveries.count.mockResolvedValue(1)],
    ['hóa đơn điện tử', () => { order.vat_invoice_data = { ikey: 'demo-invoice', issueDate: '2026-12-01' }; }],
    ['kỳ kế toán', () => {
      receipts.find.mockResolvedValue([{ date: '2026-12-01' }]);
      checkReceiptPeriods.mockRejectedValue(new BadRequestException('kỳ kế toán đã khóa'));
    }],
  ] as const)('blocks rollback with %s', async (message, arrange) => {
    arrange();
    await expect(service.revertOrderDeposit(5, 'Khách đổi mẫu')).rejects.toThrow(message);
    expect(orders.save).not.toHaveBeenCalled();
  });

  it('preserves the allocated deposit and the payment summary after rollback', async () => {
    const receipt = {
      id: 1, date: '2026-12-01', type: 'INCOME', status: 'COMPLETED', amount: 500,
      allocations: [{ refCode: order.order_code, amount: 300 }, { refCode: 'SO-TEST-02', amount: 200 }],
    };
    receipts.find.mockResolvedValue([receipt]);
    const before = await service.getPaymentSummary(order.order_code);
    const saved = await service.revertOrderDeposit(5, 'Khách đổi mẫu');
    expect(saved.paid_amount).toBe(300);
    expect(before).toMatchObject({ paid_amount: 300, remaining_amount: 700 });
    expect(await service.getPaymentSummary(saved.order_code)).toEqual(before);
    expect(receipt.allocations[0]).toEqual({ refCode: saved.order_code, amount: 300 });
    expect(receipts.save).not.toHaveBeenCalled();
    expect(receipts.update).not.toHaveBeenCalled();
    expect(receipts.delete).not.toHaveBeenCalled();
  });

  it('retries checklist sync after commit without saving or auditing twice', async () => {
    service.applyChecklistStage.mockRejectedValueOnce(new Error('sync failed'));
    await expect(service.revertOrderDeposit(5, 'Khách đổi mẫu')).resolves.toMatchObject({ status: SalesOrderStatus.SO_PENDING });
    await expect(service.revertOrderDeposit(5, '')).resolves.toMatchObject({ status: SalesOrderStatus.SO_PENDING });
    expect(orders.save).toHaveBeenCalledTimes(1);
    expect(service.systemService.logAction).toHaveBeenCalledTimes(1);
    expect(service.applyChecklistStage).toHaveBeenCalledTimes(2);
    expect(service.logger.error).toHaveBeenCalledTimes(1);
  });

  it.each([SalesOrderStatus.IN_PRODUCTION, SalesOrderStatus.DELIVERED, SalesOrderStatus.COMPLETED])(
    'rejects reverting from %s',
    async status => {
      order.status = status;
      await expect(service.revertOrderDeposit(5, 'Khách đổi mẫu', { id: 1 })).rejects.toThrow(BadRequestException);
    },
  );

  it('moves DEPOSITED back to SO_CONFIRMED when confirmed_at is set and is idempotent on retry', async () => {
    order.confirmed_at = new Date('2026-12-20T00:00:00Z');
    const saved = await service.revertOrderDeposit(5, 'Khách đổi mẫu', { id: 1, username: 'test.user01' });
    expect(saved.status).toBe(SalesOrderStatus.SO_CONFIRMED);
    expect(service.systemService.logAction).toHaveBeenCalledWith(
      'SALES', 'REVERT_STATUS', expect.stringContaining('SO_CONFIRMED'), 1, 'test.user01', 'SO-TEST-01',
      expect.objectContaining({ from: SalesOrderStatus.DEPOSITED, to: SalesOrderStatus.SO_CONFIRMED, reason: 'Khách đổi mẫu' }),
      undefined, undefined, expect.anything(),
    );
    expect(service.applyChecklistStage).toHaveBeenCalledWith(5, SalesOrderStatus.SO_CONFIRMED, expect.anything());

    await expect(service.revertOrderDeposit(5, '')).resolves.toMatchObject({ status: SalesOrderStatus.SO_CONFIRMED });
    expect(orders.save).toHaveBeenCalledTimes(1);
  });
});
