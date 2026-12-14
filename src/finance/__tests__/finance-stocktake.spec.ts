import { FinanceController } from '../finance.controller';
import { FinanceService } from '../finance.service';

describe('Stocktake finance transactions', () => {
  function setup() {
    const repo = {
      create: jest.fn(data => ({ ...data })),
      save: jest.fn(async data => ({ id: 1, ...data })),
      findOne: jest.fn().mockResolvedValue({ reference_type: ' stocktake_shortage ', date: '2026-12-02' }),
    };
    const manager = { getRepository: jest.fn(() => repo) };
    const transaction = jest.fn(async callback => callback(manager));
    const service = new FinanceService({ manager: { transaction } } as any, null, null, null, null, null, null);
    return { controller: new FinanceController(service), service, manager, repo, transaction };
  }

  it.each([' stocktake_shortage ', 'Stocktake_Surplus'])('rejects creating or switching to %s through the general API', async referenceType => {
    const { controller, transaction } = setup();
    await expect(controller.createTransaction({ reference_type: referenceType })).rejects.toMatchObject({ status: 400 });
    await expect(controller.updateTransaction(1, { reference_type: referenceType })).rejects.toMatchObject({ status: 400 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects switching away from a normalized stocktake type and prevents ID-based overwrite on create', async () => {
    const { controller, repo } = setup();
    await expect(controller.updateTransaction(1, { reference_type: 'PURCHASE' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.createTransaction({ id: 1, reference_type: 'PURCHASE' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.updateTransaction(2, { stocktake_voucher_id: 3 })).rejects.toMatchObject({ status: 400 });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it.each([
    [' stocktake_shortage ', 'STOCKTAKE_SHORTAGE', 'EXPENSE'],
    ['Stocktake_Surplus', 'STOCKTAKE_SURPLUS', 'INCOME'],
  ])('creates a linked non-cash entry through the internal path for %s', async (referenceType, normalizedType, type) => {
    const { service, manager } = setup();
    const entry = await service.createStocktakeTransaction({
      stocktake_voucher_id: 3,
      reference_type: referenceType,
      reference_code: 'KK-DEMO',
      date: '2026-12-02',
      amount: 60,
      description: 'Kiểm kê Demo',
      allocations: [],
    }, manager as any);
    expect(entry).toMatchObject({
      stocktake_voucher_id: 3, reference_type: normalizedType, type, cash_account_id: null,
      amount: 60, status: 'COMPLETED', is_accounting: false,
    });
  });
});
