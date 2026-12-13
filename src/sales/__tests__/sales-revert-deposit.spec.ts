import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';

describe('SalesService.revertOrderDeposit', () => {
  let service: any;
  let order: any;
  let orders: any;

  beforeEach(() => {
    order = { id: 5, order_code: 'SO-TEST-01', status: SalesOrderStatus.DEPOSITED };
    orders = { findOne: jest.fn(async () => order), save: jest.fn(async (o) => o) };
    const manager = { getRepository: jest.fn((e: any) => (e === SalesOrder ? orders : {})) };
    service = Object.create(SalesService.prototype);
    service.orderRepo = orders;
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
    expect(service.applyChecklistStage).toHaveBeenCalledWith(5, SalesOrderStatus.SO_PENDING);
  });

  it.each([SalesOrderStatus.IN_PRODUCTION, SalesOrderStatus.DELIVERED, SalesOrderStatus.COMPLETED, SalesOrderStatus.SO_PENDING])(
    'rejects reverting from %s',
    async status => {
      order.status = status;
      await expect(service.revertOrderDeposit(5, 'Khách đổi mẫu', { id: 1 })).rejects.toThrow(BadRequestException);
    },
  );
});
