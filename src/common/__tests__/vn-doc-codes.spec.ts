import { Like } from 'typeorm';
import { CustomersService } from '../../customers/customers.service';
import { InventoryAdjustmentRequestsService } from '../../inventory/inventory-adjustment-requests.service';
import { SalesReturnService } from '../../sales/sales-return.service';
import { SalesService } from '../../sales/sales.service';

function latestCodeRepo(row: object) {
  const query = {
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(row),
  };
  return { createQueryBuilder: () => query, query };
}

describe('Document codes at the Vietnamese month boundary', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['SO', 'SO'],
    ['QUOTE', 'BG'],
  ] as const)('increments the April sequence for %s', async (type, prefix) => {
    const orderRepo = latestCodeRepo({ order_code: prefix + '-2604-0007' });
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), { orderRepo });

    await expect(service.generateOrderCode(type)).resolves.toBe(prefix + '-2604-0008');
    expect(orderRepo.query.where).toHaveBeenCalledWith(expect.any(String), { code: prefix + '-2604-%' });
  });

  it('increments the April customer sequence', async () => {
    const customerRepo = {
      find: jest.fn().mockResolvedValue([{ code: 'KH-2604-0012' }, { code: 'KH-2604-0002' }]),
    };
    const service: CustomersService = Object.assign(Object.create(CustomersService.prototype), { customerRepo });

    await expect(service['generateCustomerCode']()).resolves.toBe('KH-2604-0013');
    expect(customerRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: { code: Like('KH-2604-%') },
    }));
  });

  it('increments the highest return number for April 1', async () => {
    const returnRepo = {
      find: jest.fn().mockResolvedValue([{ return_code: 'RT-260401-009' }, { return_code: 'RT-260401-002' }]),
    };
    const service: SalesReturnService = Object.assign(Object.create(SalesReturnService.prototype), { returnRepo });

    await expect(service['generateReturnCode']()).resolves.toBe('RT-260401-010');
    expect(returnRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: { return_code: Like('RT-260401-%') },
    }));
  });

  it('uses the full April 1 date for inventory adjustments', () => {
    const service: InventoryAdjustmentRequestsService = Object.create(InventoryAdjustmentRequestsService.prototype);
    expect(service['generateCode']()).toMatch(/^DCT-20260401-[A-Z0-9]+$/);
  });
});
