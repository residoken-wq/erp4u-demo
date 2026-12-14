import { CashFlowService } from '../finance/cash-flow.service';
import { CustomersService } from './customers.service';

describe('Customer profile receivables', () => {
  it('matches the cash flow receivables report after returns, credit and opening balance payments', async () => {
    const customer = { id: 1, name: 'Khách Test 01', contacts: [] };
    const order = {
      id: 11, customer_id: customer.id, customer, order_code: 'SO-TEST-11',
      status: 'COMPLETED', total_amount: '1000.00', paid_amount: '900.00',
      delivery_date: null, items: [],
    };
    const transRepo = { find: jest.fn().mockResolvedValue([
      { type: 'INCOME', status: 'COMPLETED', reference_code: order.order_code, amount: 600 },
      { type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-1', amount: 100 },
    ]) };
    const manager = { getRepository: (name: string) => {
      if (name === 'Transaction') return transRepo;
      if (name === 'CustomerOpeningBalance') return { find: async () => [
        { id: 1, customer_id: customer.id, customer, code: 'DKKH-1', amount: 300, as_of_date: '2026-11-30' },
      ] };
      throw new Error('Unregistered test repository');
    } };
    const salesReturns = {
      getOrderReturnFinancialSummaryMap: async () => new Map([
        [order.id, { returned_amount: 200, credited_amount: 50, refunded_amount: 0 }],
      ]),
    };
    const customerRepo = {
      manager,
      find: async () => [{ ...customer, orders: [order] }],
      findOne: async () => ({ ...customer, orders: [order] }),
    };
    const customers = new CustomersService(customerRepo as any, null, null, null, transRepo as any, null,
      undefined, undefined, salesReturns as any);
    const cashFlow = new CashFlowService(transRepo as any, { manager, find: async () => [order] } as any,
      null, null, undefined, salesReturns as any);

    const [profile] = await customers.findAll();
    const portrait = await customers.getPortrait360Data(customer.id);
    const [receivable] = await cashFlow.getReceivables();

    expect(receivable.orders.map(row => row.remaining)).toEqual([250, 200]);
    expect(profile).toMatchObject({ opening_debt: 200, current_debt: 450 });
    expect(portrait.summary).toMatchObject({ total_paid: 550, total_debt: 450 });
    expect(profile.current_debt).toBe(receivable.remaining);
    expect(portrait.summary.total_debt).toBe(receivable.remaining);
  });
});
