import { BadRequestException } from '@nestjs/common';
import { CashAccountsService } from '../cash-accounts.service';
import { FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS, UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';

describe('CashAccountsService — getDefaults & updateDefaults (TEST-COV3)', () => {
  const unclassifiedAcc = {
    id: 1,
    code: UNCLASSIFIED_ACCOUNT_CODE,
    name: 'Chưa phân loại',
    type: 'UNCLASSIFIED' as const,
    is_system: true,
    is_active: true,
    is_default: false,
    sort_order: 999,
  };
  const cashAcc = {
    id: 2,
    code: 'CASH_01',
    name: 'Quỹ tiền mặt Demo',
    type: 'CASH' as const,
    is_system: false,
    is_active: true,
    is_default: true,
    sort_order: 1,
  };
  const bankAcc = {
    id: 3,
    code: 'BANK_01',
    name: 'Ngân hàng Demo',
    type: 'BANK' as const,
    is_system: false,
    is_active: true,
    is_default: false,
    sort_order: 2,
  };
  const inactiveBank = {
    id: 4,
    code: 'BANK_OLD',
    name: 'Ngân hàng Ngừng HĐ',
    type: 'BANK' as const,
    is_system: false,
    is_active: false,
    is_default: false,
    sort_order: 3,
  };

  function createHarness(overrides?: {
    accounts?: any[];
    systemConfig?: Record<string, string>;
  }) {
    const accounts = (overrides?.accounts ?? [unclassifiedAcc, cashAcc, bankAcc, inactiveBank]).map((a) => ({ ...a }));
    const systemConfig: Record<string, string> = { ...(overrides?.systemConfig ?? {}) };

    const qbUpdate = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const accountRepo: any = {
      find: jest.fn(async ({ where }: any = {}) => {
        if (where?.is_active !== undefined) {
          return accounts.filter((a) => a.is_active === where.is_active);
        }
        return accounts;
      }),
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) {
          return accounts.find((a) => a.id === Number(where.id)) ?? null;
        }
        return null;
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const found = accounts.find((a) => a.id === id);
        if (found) Object.assign(found, patch);
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn(() => qbUpdate),
    };

    const manager: any = {
      getRepository: jest.fn(() => accountRepo),
    };
    accountRepo.manager = {
      transaction: jest.fn(async (cb: any) => cb(manager)),
    };

    const activityLogRepo: any = {
      create: jest.fn((x) => ({ id: 800, ...x })),
      save: jest.fn(async (x) => ({ id: 800, ...x })),
    };

    const systemService: any = {
      getValue: jest.fn(async (k: string) => systemConfig[k] ?? ''),
      setValue: jest.fn(async (k: string, v: string) => {
        systemConfig[k] = v;
      }),
    };

    const service = new CashAccountsService(
      accountRepo,
      {} as any,
      activityLogRepo,
      systemService,
    );

    return { service, accounts, systemConfig, accountRepo, activityLogRepo, systemService, qbUpdate };
  }

  it('rejects UNCLASSIFIED, inactive, or nonexistent accounts in updateDefaults', async () => {
    const { service, systemService } = createHarness();

    await expect(
      service.updateDefaults({ default_account_id: unclassifiedAcc.id }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateDefaults({ default_bank_account_id: inactiveBank.id }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateDefaults({ default_cash_account_id: 999 }),
    ).rejects.toThrow(BadRequestException);

    expect(systemService.setValue).not.toHaveBeenCalled();
  });

  it('updates configured defaults, flips is_default flag in transaction, and writes audit log', async () => {
    const { service, systemConfig, accounts, activityLogRepo, qbUpdate } = createHarness();

    const result = await service.updateDefaults(
      {
        default_account_id: bankAcc.id,
        default_cash_account_id: cashAcc.id,
        default_bank_account_id: bankAcc.id,
      },
      { id: 9, username: 'ketoan_demo', full_name: 'Kế toán Demo' },
    );

    expect(systemConfig[FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID]).toBe('3');
    expect(systemConfig[FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_CASH_ACCOUNT_ID]).toBe('2');
    expect(systemConfig[FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_BANK_ACCOUNT_ID]).toBe('3');

    expect(qbUpdate.set).toHaveBeenCalledWith({ is_default: false });
    expect(accounts.find((a) => a.id === bankAcc.id)?.is_default).toBe(true);
    expect(activityLogRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'FINANCE',
        action: 'UPDATE_CASH_ACCOUNT_DEFAULTS',
        username: 'ketoan_demo',
      }),
    );
    expect(result).toEqual({
      default_account_id: 3,
      default_cash_account_id: 2,
      default_bank_account_id: 3,
    });
  });

  it('falls back to flag/type order when system config values are missing or point to inactive accounts', async () => {
    const { service } = createHarness({
      systemConfig: {
        [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID]: 'not-a-number',
        [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_BANK_ACCOUNT_ID]: String(inactiveBank.id),
      },
    });

    const defaults = await service.getDefaults();
    expect(defaults).toEqual({
      default_account_id: cashAcc.id,
      default_cash_account_id: cashAcc.id,
      default_bank_account_id: bankAcc.id,
    });
  });

  it('returns null defaults when no selectable active accounts exist', async () => {
    const { service } = createHarness({
      accounts: [unclassifiedAcc, inactiveBank],
    });

    const defaults = await service.getDefaults();
    expect(defaults).toEqual({
      default_account_id: null,
      default_cash_account_id: null,
      default_bank_account_id: null,
    });
  });
});
