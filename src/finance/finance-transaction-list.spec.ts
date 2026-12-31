import { BadRequestException } from '@nestjs/common';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

const base = {
  date: '2026-05-03', created_at: new Date('2026-05-03T08:00:00Z'),
  type: 'EXPENSE', status: 'COMPLETED', amount: 300, description: 'Demo',
  partner_name: 'Đối tác Demo', supplier_id: 9, category_id: 2,
  category: { id: 2, name: 'Demo', color: 'blue', description: 'Extra' },
  cash_account_id: 3,
  cash_account: { id: 3, type: 'BANK', name: 'Demo', is_system: false, account_number: '00001234', note: 'Extra' },
  reference_code: 'PO-DEMO', reference_type: 'PURCHASE', allocations: [{ poCode: 'PO-DEMO', amount: 300 }],
  is_external_order: false, project_id: null, task_id: null, vat_invoice_code: 'DEMO', vat_invoice_url: '/demo',
  is_accounting: true, accounting_invoice_code: 'DEMO', accounting_note: 'Demo',
  payment_method: 'BANK', pos_shift_id: 1, cod_tracking_code: null,
  customer_opening_balance_id: null, payment_return_reason: null, attachments: ['/demo'], business_date: '2026-05-03',
};
const rows = [
  { ...base, id: 4, type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-DEMO',
    allocations: [{ refCode: 'SO-DEMO', amount: 300 }], supplier_id: null, is_accounting: false },
  { ...base, id: 3 },
  { ...base, id: 2, project_id: 7, task_id: 8, category: null },
  { ...base, id: 1, date: '2026-05-02', status: 'CANCELLED', cash_account: null, cash_account_id: null,
    reference_type: 'SALES', reference_code: null, allocations: [{ refCode: 'SO-OTHER', amount: 300 }] },
];

function project(row: any, select: any) {
  if (!row || !select || select === true) return row;
  return Object.fromEntries(Object.keys(select).map(key => [key, project(row[key], select[key])]));
}

function setup() {
  const find = jest.fn(async ({ select }) => rows.map(row => project(row, select)));
  const service = Object.assign(Object.create(FinanceService.prototype), {
    transRepo: { find },
    ownerScope: { predicate: async actor => actor && ({ parameters: { salesOwnerScopeActorId: actor.id } }) },
    orderRepo: { find: async () => [
      { order_code: 'SO-DEMO', assigned_to_id: 7 }, { order_code: 'SO-OTHER', assigned_to_id: 8 },
    ] },
  });
  return { controller: new FinanceController(service), find };
}

describe('GET finance/transactions', () => {
  it.each([
    [null, [4, 3, 2, 1]], [{ id: 7 }, [4, 3, 2]], [{ id: 8 }, [3, 2, 1]], [{ id: null }, []],
  ] as const)('preserves visible rows and fields for %j', async (user, ids) => {
    const { controller } = setup();
    const read = (view?: string) => controller.getTransactions('2026-05', 'ALL', 'ALL', 'ALL', { user }, view);
    const full = await read();
    const list = await read('list');
    expect(full.map(row => row.id)).toEqual(ids);
    expect(list.map(row => row.id)).toEqual(ids);
    full.forEach(({ attachments, business_date, category, cash_account, ...fields }, i) => {
      expect(attachments).toEqual(['/demo']);
      expect(business_date).toBe(base.business_date);
      expect(list[i]).toStrictEqual({
        ...fields,
        category: category && { id: category.id, name: category.name, color: category.color },
        cash_account: cash_account && {
          id: cash_account.id, name: cash_account.name, type: cash_account.type,
          is_system: cash_account.is_system, account_number_masked: cash_account.account_number_masked,
        },
      });
      if (cash_account) expect(cash_account.account_number_masked).toBe('****1234');
    });
  });

  it('uses the same filters, relations and ordering without pagination', async () => {
    const { controller, find } = setup();
    await controller.getTransactions('2026-05', 'EXPENSE', 'COMPLETED', '3');
    await controller.getTransactions('2026-05', 'EXPENSE', 'COMPLETED', '3', undefined, 'list');
    const [[full], [list]] = find.mock.calls;
    expect(full.select).toBeUndefined();
    expect(list.select).toBeDefined();
    expect({ ...list, select: undefined }).toEqual(full);
    expect(full).toEqual({
      where: { date: expect.anything(), type: 'EXPENSE', status: 'COMPLETED', cash_account_id: 3 },
      relations: ['category', 'cash_account'], order: { date: 'DESC', id: 'DESC' },
    });
  });

  it.each(['', 'full', 'LIST'])('rejects view=%s', view => {
    const { controller, find } = setup();
    expect(() => controller.getTransactions(undefined, undefined, undefined, undefined, undefined, view))
      .toThrow(BadRequestException);
    expect(find).not.toHaveBeenCalled();
  });
});
