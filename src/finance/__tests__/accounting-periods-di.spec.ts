import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AccountingPeriodService } from '../accounting-periods.service';
import { CashAccountsService } from '../cash-accounts.service';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { CashAccount } from '../entities/cash-account.entity';
import { Transaction } from '../transaction.entity';

describe('AccountingPeriodService dependency injection', () => {
  const repositories = [CashAccount, Transaction, AccountingPeriod, AccountingPeriodReconciliation]
    .map(entity => ({ provide: getRepositoryToken(entity), useValue: {} }));

  it.each([
    ['cash accounts first', [CashAccountsService, AccountingPeriodService]],
    ['periods first', [AccountingPeriodService, CashAccountsService]],
  ])('wires cash accounts into period details (%s)', async (_label, providers) => {
    const moduleRef = await Test.createTestingModule({ providers: [...providers, ...repositories] }).compile();
    const periods = moduleRef.get(AccountingPeriodService);
    const cashAccounts = moduleRef.get(CashAccountsService);
    expect((periods as any).cashAccountsService).toBe(cashAccounts);
    expect((cashAccounts as any).accountingPeriodService).toBe(periods);
  });
});
