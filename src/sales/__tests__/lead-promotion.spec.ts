jest.mock('../../customers/promote-lead', () => ({ promoteLeadToCustomer: jest.fn().mockResolvedValue(undefined) }));

import { promoteLeadToCustomer } from '../../customers/promote-lead';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';

const promote = promoteLeadToCustomer as jest.Mock;

describe('Khách tiềm năng tự thành khách hàng khi đơn được xác nhận (LEAD-AUTO)', () => {
  beforeEach(() => promote.mockClear());

  describe('confirmOrder', () => {
    function setup(order: any) {
      const orders = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn(async (o: any) => o) };
      const items = { find: jest.fn().mockResolvedValue([]), update: jest.fn() };
      const repos = new Map<any, any>([[SalesOrder, orders], [SalesOrderItem, items]]);
      const manager = { getRepository: (e: any) => repos.get(e) };
      const service: any = Object.create(SalesService.prototype);
      service.orderRepo = { manager: { transaction: async (cb: any) => cb(manager) } };
      service.captureExpectedCosts = jest.fn().mockResolvedValue(undefined);
      service.systemService = { logAction: jest.fn().mockResolvedValue({}) };
      return { service, manager };
    }

    it('gọi chuyển khách trong cùng transaction ở lần xác nhận đầu', async () => {
      const { service, manager } = setup({ id: 1, order_code: 'SO-DEMO-01', status: SalesOrderStatus.SO_PENDING, customer_id: 7 });
      await service.confirmOrder(1, { id: 3, username: 'demo' });
      expect(promote).toHaveBeenCalledTimes(1);
      expect(promote).toHaveBeenCalledWith(manager, 7);
    });

    it('không gọi khi đơn đã xác nhận từ trước', async () => {
      const { service } = setup({
        id: 1, order_code: 'SO-DEMO-02', status: SalesOrderStatus.SO_CONFIRMED, customer_id: 7, confirmed_at: new Date(),
      });
      await service.confirmOrder(1, { id: 3, username: 'demo' });
      expect(promote).not.toHaveBeenCalled();
    });

    it('không gọi khi đơn còn ở QUOTATION (bị từ chối)', async () => {
      const { service } = setup({ id: 1, order_code: 'SO-DEMO-03', status: SalesOrderStatus.QUOTATION, customer_id: 7 });
      await expect(service.confirmOrder(1, { id: 3, username: 'demo' })).rejects.toThrow();
      expect(promote).not.toHaveBeenCalled();
    });
  });

  describe('updateOrderFields', () => {
    function setup(order: any) {
      const orders = {
        findOne: jest.fn(async () => order),
        save: jest.fn(async (o: any) => o),
        update: jest.fn(),
      };
      const customers = { findOne: jest.fn().mockResolvedValue({ id: 9, name: 'Khách hàng Demo 01', is_active: true }) };
      const repos = new Map<any, any>([[SalesOrder, orders], ['Customer', customers]]);
      const manager: any = { getRepository: jest.fn((e: any) => repos.get(e) ?? customers) };
      const service: any = Object.create(SalesService.prototype);
      service.dataSource = { transaction: async (cb: any) => cb(manager) };
      service.orderRepo = orders;
      service.systemService = { logAction: jest.fn().mockResolvedValue({}) };
      service.syncStatusChecklist = jest.fn().mockResolvedValue(undefined);
      service.findOne = jest.fn().mockResolvedValue({});
      service.assertCustomerScope = jest.fn().mockResolvedValue(undefined);
      return { service, manager, order };
    }
    const baseOrder = (over: any = {}) => ({
      id: 1, order_code: 'SO-DEMO-10', status: SalesOrderStatus.SO_CONFIRMED, customer_id: 7, customer_name: 'Khách hàng Demo 01',
      payment_status: PaymentStatus.PAID, is_production_sample_approved: true, items: [], ...over,
    });

    it('đặt cọc gọi chuyển khách', async () => {
      const { service, manager } = setup(baseOrder());
      await service.updateOrderFields(1, {}, SalesOrderStatus.DEPOSITED);
      expect(promote).toHaveBeenCalledWith(manager, 7);
    });

    it('bắt đầu sản xuất gọi chuyển khách', async () => {
      const { service, manager } = setup(baseOrder({ status: SalesOrderStatus.SAMPLE_APPROVED }));
      await service.updateOrderFields(1, {}, SalesOrderStatus.IN_PRODUCTION);
      expect(promote).toHaveBeenCalledWith(manager, 7);
    });

    it('hoàn tất đơn đã giao gọi chuyển khách', async () => {
      const { service, manager } = setup(baseOrder({ status: SalesOrderStatus.DELIVERED }));
      await service.updateOrderFields(1, {}, SalesOrderStatus.COMPLETED);
      expect(promote).toHaveBeenCalledWith(manager, 7);
    });

    it('đổi khách trên đơn đã xác nhận gọi chuyển khách với khách mới', async () => {
      const { service, manager } = setup(baseOrder({ confirmed_at: new Date() }));
      await service.updateOrderFields(1, { customer_id: 9 });
      expect(promote).toHaveBeenCalledWith(manager, 9);
    });

    it('đổi khách trên đơn đang ở PLANNED gọi chuyển khách', async () => {
      const { service, manager } = setup(baseOrder({ status: SalesOrderStatus.PLANNED }));
      await service.updateOrderFields(1, { customer_id: 9 });
      expect(promote).toHaveBeenCalledWith(manager, 9);
    });

    it('đổi khách trên đơn SO_PENDING chưa xác nhận không gọi', async () => {
      const { service } = setup(baseOrder({ status: SalesOrderStatus.SO_PENDING }));
      await service.updateOrderFields(1, { customer_id: 9 });
      expect(promote).not.toHaveBeenCalled();
    });

    it('sửa ghi chú đơn đã xác nhận (không đổi khách, không chuyển trạng thái) không gọi', async () => {
      const { service } = setup(baseOrder({ confirmed_at: new Date() }));
      await service.updateOrderFields(1, { note: 'Ghi chú demo' });
      expect(promote).not.toHaveBeenCalled();
    });
  });
});
