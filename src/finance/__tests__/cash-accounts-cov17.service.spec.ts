import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CashAccountsService } from '../cash-accounts.service';
import { FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS, UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';

describe('CashAccountsService (TEST-COV17)', () => {
    const unclassifiedAcc = {
        id: 1,
        code: UNCLASSIFIED_ACCOUNT_CODE,
        name: 'Chưa phân loại',
        type: 'UNCLASSIFIED' as const,
        bank_name: null,
        account_number: null,
        account_holder: null,
        initial_balance: 0,
        is_system: true,
        is_active: true,
        is_default: false,
        sort_order: 999,
    };

    const cashAcc = {
        id: 2,
        code: 'CASH_MAIN',
        name: 'Quỹ tiền mặt chính',
        type: 'CASH' as const,
        bank_name: null,
        account_number: null,
        account_holder: null,
        initial_balance: 500000,
        is_system: false,
        is_active: true,
        is_default: true,
        sort_order: 1,
    };

    const bankAcc = {
        id: 3,
        code: 'BANK_VCB',
        name: 'Vietcombank HCM',
        type: 'BANK' as const,
        bank_name: 'Vietcombank',
        account_number: '0071001234567',
        account_holder: 'CONG TY DEMO',
        initial_balance: 1000000,
        is_system: false,
        is_active: true,
        is_default: false,
        sort_order: 2,
    };

    const inactiveAcc = {
        id: 4,
        code: 'CASH_OLD',
        name: 'Quỹ cũ ngừng dùng',
        type: 'CASH' as const,
        bank_name: null,
        account_number: null,
        account_holder: null,
        initial_balance: 0,
        is_system: false,
        is_active: false,
        is_default: false,
        sort_order: 3,
    };

    function createHarness(overrides?: {
        accounts?: any[];
        transactions?: any[];
        systemConfig?: Record<string, string>;
        withActivityLog?: boolean;
        withPeriodService?: boolean;
        withReconRepo?: boolean;
        reconCount?: number;
        withTransactionManager?: boolean;
    }) {
        const accounts = overrides?.accounts ?? [cashAcc, bankAcc, inactiveAcc, unclassifiedAcc];
        const transactions = overrides?.transactions ?? [];
        const systemConfig = overrides?.systemConfig ?? {};

        const qbUpdate = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            whereInIds: jest.fn().mockReturnThis(),
            execute: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        const accountRepo: any = {
            find: jest.fn().mockResolvedValue(accounts),
            findOne: jest.fn(async ({ where }: any) => {
                if (where?.id !== undefined) return accounts.find((a) => a.id === Number(where.id)) ?? null;
                if (where?.code !== undefined) return accounts.find((a) => a.code === where.code) ?? null;
                return null;
            }),
            create: jest.fn((data) => ({ id: 99, ...data })),
            save: jest.fn(async (data) => ({ id: data.id || 99, ...data })),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
            createQueryBuilder: jest.fn(() => qbUpdate),
        };

        const transQb: any = {
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue(transactions),
        };

        const transRepo: any = {
            find: jest.fn().mockResolvedValue(transactions),
            count: jest.fn().mockResolvedValue(0),
            createQueryBuilder: jest.fn((alias?: string) => (alias ? transQb : qbUpdate)),
        };

        const activityLogRepo: any = overrides?.withActivityLog === false
            ? undefined
            : {
                create: jest.fn((x) => ({ id: 501, timestamp: new Date(), ...x })),
                save: jest.fn(async (x) => ({ id: 501, ...x })),
                find: jest.fn().mockResolvedValue([]),
            };

        const reconRepo: any = overrides?.withReconRepo === false
            ? undefined
            : { count: jest.fn().mockResolvedValue(overrides?.reconCount ?? 0) };

        const manager: any = {
            getRepository: jest.fn((entity: any) => {
                if (entity?.name === 'CashAccount') return accountRepo;
                if (entity?.name === 'Transaction') return transRepo;
                if (entity?.name === 'ActivityLog') return activityLogRepo;
                if (entity?.name === 'AccountingPeriodReconciliation') return reconRepo;
                return accountRepo;
            }),
        };

        if (overrides?.withTransactionManager !== false) {
            accountRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
            transRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
        }

        const systemService: any = {
            getValue: jest.fn(async (k: string) => systemConfig[k] ?? ''),
            setValue: jest.fn(async (k: string, v: string) => {
                systemConfig[k] = v;
            }),
        };

        const accountingPeriodService: any = overrides?.withPeriodService
            ? {
                getLedgerSnapshots: jest.fn().mockResolvedValue([]),
                assertPeriodsOpen: jest.fn().mockResolvedValue(undefined),
            }
            : undefined;

        const service = new CashAccountsService(
            accountRepo,
            transRepo,
            activityLogRepo,
            systemService,
            accountingPeriodService,
            reconRepo,
        );

        return {
            service,
            accountRepo,
            transRepo,
            transQb,
            activityLogRepo,
            reconRepo,
            systemService,
            accountingPeriodService,
            qbUpdate,
        };
    }

    describe('findAll & findOneSafe', () => {
        it('filters by inactive, system, type, and search term', async () => {
            const { service } = createHarness();

            const activeOnly = await service.findAll();
            expect(activeOnly.map((a) => a.id)).toEqual([2, 3, 1]);

            const nonSystemBank = await service.findAll({
                includeInactive: true,
                includeSystem: false,
                type: 'BANK',
                q: 'vietcom',
            });
            expect(nonSystemBank.map((a) => a.id)).toEqual([3]);

            const noMatch = await service.findAll({ q: 'KHONG_TON_TAI' });
            expect(noMatch).toEqual([]);
        });

        it('returns safe dto or throws NotFoundException in findOneSafe', async () => {
            const { service } = createHarness();

            const dto = await service.findOneSafe(3);
            expect(dto.account_number_masked).toMatch(/\*/);

            await expect(service.findOneSafe(999)).rejects.toThrow(NotFoundException);
        });
    });

    describe('create', () => {
        it('rejects invalid code, system code/type, unsupported type, empty name, duplicate code, and inactive default', async () => {
            const { service } = createHarness();

            await expect(service.create({ code: 'a', name: 'Quỹ A' })).rejects.toThrow(BadRequestException);
            await expect(service.create({ code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Test' })).rejects.toThrow(BadRequestException);
            await expect(service.create({ code: 'NEW_ACC', name: 'Test', type: 'UNCLASSIFIED' })).rejects.toThrow(BadRequestException);
            await expect(service.create({ code: 'NEW_ACC', name: 'Test', type: 'CRYPTO' as any })).rejects.toThrow(BadRequestException);
            await expect(service.create({ code: 'NEW_ACC', name: '   ' })).rejects.toThrow(BadRequestException);
            await expect(service.create({ code: 'CASH_MAIN', name: 'Trùng mã' })).rejects.toThrow(ConflictException);
            await expect(
                service.create({ code: 'NEW_CASH', name: 'Quỹ Demo', is_default: true, is_active: false }),
            ).rejects.toThrow(BadRequestException);
        });

        it('creates default bank account, clears previous defaults, syncs SystemService, and audits', async () => {
            const { service, accountRepo, systemService, qbUpdate } = createHarness();

            const created = await service.create(
                {
                    code: 'bank_acb',
                    name: 'ACB Demo',
                    type: 'BANK',
                    bank_name: 'ACB',
                    account_number: '123456789',
                    account_holder: 'CONG TY DEMO',
                    initial_balance: 200000,
                    is_default: true,
                    note: 'Tài khoản test',
                },
                { id: 1, username: 'tester', full_name: 'Tester Demo' },
            );

            expect(qbUpdate.set).toHaveBeenCalledWith({ is_default: false });
            expect(accountRepo.save).toHaveBeenCalled();
            expect(systemService.setValue).toHaveBeenCalledWith(
                expect.any(String),
                String(created.id),
                'Default Finance Cash Account ID',
            );
            expect(created.code).toBe('BANK_ACB');
            expect(created.is_default).toBe(true);
        });
    });

    describe('update', () => {
        it('validates existence, immutable code, system account constraints, active/default invariants, and empty name', async () => {
            const { service } = createHarness();

            await expect(service.update(999, { name: 'X' })).rejects.toThrow(NotFoundException);
            await expect(service.update(2, { code: 'CHANGED' })).rejects.toThrow(BadRequestException);
            await expect(service.update(1, { is_active: false })).rejects.toThrow(BadRequestException);
            await expect(service.update(1, { is_default: true })).rejects.toThrow(BadRequestException);
            await expect(service.update(1, { type: 'CASH' })).rejects.toThrow(BadRequestException);
            await expect(service.update(3, { type: 'UNCLASSIFIED' })).rejects.toThrow(BadRequestException);
            await expect(service.update(3, { is_default: true, is_active: false })).rejects.toThrow(BadRequestException);
            await expect(service.update(2, { is_active: false })).rejects.toThrow(BadRequestException);
            await expect(service.update(2, { name: '   ' })).rejects.toThrow(BadRequestException);
        });

        it('clears account_number when clear_account_number=true, ignores masked input, and sets new default', async () => {
            const { service, accountRepo, systemService } = createHarness();

            await service.update(3, {
                clear_account_number: true,
                is_default: true,
                bank_name: 'VCB Mới',
                account_holder: null,
                initial_balance: 500,
                sort_order: 5,
                note: 'Ghi chú mới',
            });

            expect(accountRepo.update).toHaveBeenCalledWith(
                3,
                expect.objectContaining({
                    account_number: null,
                    is_default: true,
                    bank_name: 'VCB Mới',
                    account_holder: null,
                }),
            );
            expect(systemService.setValue).toHaveBeenCalledWith(
                expect.any(String),
                '3',
                'Default Finance Cash Account ID',
            );

            await service.update(3, { account_number: '****4567' });
            expect(accountRepo.update).toHaveBeenLastCalledWith(
                3,
                expect.objectContaining({ account_number: '0071001234567' }),
            );

            await service.update(3, { account_number: '9988776655' });
            expect(accountRepo.update).toHaveBeenLastCalledWith(
                3,
                expect.objectContaining({ account_number: '9988776655' }),
            );
        });
    });

    describe('setDefault & remove', () => {
        it('rejects missing, system, or inactive accounts in setDefault and updates valid account', async () => {
            const { service, accountRepo, systemService } = createHarness();

            await expect(service.setDefault(999)).rejects.toThrow(NotFoundException);
            await expect(service.setDefault(1)).rejects.toThrow(BadRequestException);
            await expect(service.setDefault(4)).rejects.toThrow(BadRequestException);

            await service.setDefault(3, { username: 'admin_demo' });
            expect(accountRepo.update).toHaveBeenCalledWith(3, { is_default: true, updated_by: 'admin_demo' });
            expect(systemService.setValue).toHaveBeenCalledWith(expect.any(String), '3', expect.any(String));
        });

        it('rejects missing/system/used accounts in remove and deletes unused account with or without transaction manager', async () => {
            const h1 = createHarness({ reconCount: 2 });
            await expect(h1.service.remove(999)).rejects.toThrow(NotFoundException);
            await expect(h1.service.remove(1)).rejects.toThrow(BadRequestException);
            await expect(h1.service.remove(3)).rejects.toThrow(BadRequestException); // reconCount=2

            const h2 = createHarness({ withTransactionManager: false, withActivityLog: false, withReconRepo: false });
            const res = await h2.service.remove(3);
            expect(res).toEqual({ deleted: true });
            expect(h2.accountRepo.delete).toHaveBeenCalledWith(3);
        });
    });

    describe('getDefaults, updateDefaults & resolveAccountForWrite', () => {
        it('resolves defaults from SystemService config and falls back when config is invalid or throws', async () => {
            const { service, systemService } = createHarness({
                systemConfig: {
                    [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID]: '3',
                    [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_CASH_ACCOUNT_ID]: 'invalid',
                },
            });

            const res1 = await service.getDefaults();
            expect(res1.default_account_id).toBe(3);
            expect(res1.default_cash_account_id).toBe(2);

            systemService.getValue.mockRejectedValue(new Error('config error'));
            const res2 = await service.getDefaults();
            expect(res2.default_account_id).toBe(2);
            expect(res2.default_bank_account_id).toBe(3);
        });

        it('validates targets in updateDefaults and persists configs + is_default flag', async () => {
            const { service, systemService, accountRepo } = createHarness();

            await expect(service.updateDefaults({ default_account_id: 4 })).rejects.toThrow(BadRequestException);
            await expect(service.updateDefaults({ default_cash_account_id: 1 })).rejects.toThrow(BadRequestException);

            await service.updateDefaults({
                default_account_id: 3,
                default_cash_account_id: 2,
                default_bank_account_id: null,
            });
            expect(systemService.setValue).toHaveBeenCalledTimes(3);
            expect(accountRepo.update).toHaveBeenCalledWith(3, { is_default: true });
        });

        it('validates explicit accountId and auto-default channels in resolveAccountForWrite', async () => {
            const { service } = createHarness();

            await expect(service.resolveAccountForWrite(0)).rejects.toThrow(BadRequestException);
            await expect(service.resolveAccountForWrite(999)).rejects.toThrow(BadRequestException);
            await expect(service.resolveAccountForWrite(1)).rejects.toThrow(BadRequestException);
            await expect(service.resolveAccountForWrite(4)).rejects.toThrow(BadRequestException);
            await expect(service.resolveAccountForWrite(2)).resolves.toBe(2);

            await expect(service.resolveAccountForWrite(null)).rejects.toThrow(BadRequestException);
            await expect(service.resolveAccountForWrite(null, { allowAutoDefault: true, channel: 'BANK' })).resolves.toBe(3);
            await expect(service.resolveAccountForWrite(null, { allowAutoDefault: true, channel: 'CASH' })).resolves.toBe(2);
            await expect(service.resolveAccountForWrite(null, { allowAutoDefault: true, channel: 'AUTO' })).resolves.toBe(2);

            // No selectable accounts -> throws
            const emptyHarness = createHarness({ accounts: [unclassifiedAcc] });
            await expect(
                emptyHarness.service.resolveAccountForWrite('', { allowAutoDefault: true }),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('getLedger, getUnclassifiedTransactions, allocateTransactions & getAllocationLogs', () => {
        it('throws NotFoundException when query.accountId is missing, and uses period snapshots when available', async () => {
            const { service, accountingPeriodService } = createHarness({
                withPeriodService: true,
                transactions: [
                    { id: 10, date: '2026-11-05', type: 'INCOME', status: 'COMPLETED', amount: 100000, cash_account_id: 2, reference_type: 'SALES' },
                    { id: 9, date: '2026-11-05', type: 'EXPENSE', status: 'COMPLETED', amount: 20000, cash_account_id: 2, reference_type: null },
                ],
            });

            await expect(service.getLedger({ accountId: 999, month: '2026-11' })).rejects.toThrow(NotFoundException);

            // Snapshot with exactMonth accounts
            accountingPeriodService.getLedgerSnapshots.mockResolvedValueOnce([
                {
                    month: '2026-11',
                    accounts: [
                        {
                            account_id: 2,
                            is_system: false,
                            type: 'CASH',
                            opening_balance: 500000,
                            inflow: 100000,
                            outflow: 20000,
                            net_change: 80000,
                            closing_balance: 580000,
                            transaction_count: 2,
                        },
                        {
                            account_id: 1,
                            is_system: true,
                            type: 'UNCLASSIFIED',
                            opening_balance: 0,
                            inflow: 0,
                            outflow: 0,
                            net_change: 0,
                            closing_balance: 0,
                            transaction_count: 0,
                        },
                    ],
                    legacy: [],
                },
            ]);
            const snapLedger = await service.getLedger({ month: '2026-11', includeUnclassified: false });
            expect(snapLedger.accounts).toHaveLength(1);
            expect(snapLedger.transactions.map((t) => t.id)).toEqual([9, 10]);

            // Previous snapshot closing + legacy frozen row
            accountingPeriodService.getLedgerSnapshots.mockResolvedValueOnce([
                {
                    month: '2026-10',
                    accounts: [{ account_id: 2, closing_balance: 400000 }],
                    legacy: [],
                },
                {
                    month: '2026-11',
                    accounts: undefined,
                    legacy: [
                        {
                            cash_account_id: 2,
                            book_opening_balance: 400000,
                            book_inflow: 100000,
                            book_outflow: 20000,
                            book_closing_balance: 480000,
                        },
                    ],
                },
            ]);
            const legacyLedger = await service.getLedger({ month: '2026-11', accountId: 2 });
            expect(legacyLedger.accounts[0].closing_balance).toBe(480000);
        });

        it('filters unclassified transactions by type, status, month, search, even when unclassifiedAcc is missing', async () => {
            const { service, transQb } = createHarness({
                accounts: [cashAcc],
                transactions: [
                    { id: 1, type: 'INCOME', amount: 300000, cash_account: null },
                    { id: 2, type: 'EXPENSE', amount: 120000, cash_account: null },
                ],
            });

            const res = await service.getUnclassifiedTransactions({
                type: 'INCOME',
                status: 'COMPLETED',
                month: '2026-11',
                search: 'Khách hàng Test',
            });

            expect(transQb.where).toHaveBeenCalledWith('t.cash_account_id IS NULL');
            expect(transQb.andWhere).toHaveBeenCalledWith('t.type = :type', { type: 'INCOME' });
            expect(transQb.andWhere).toHaveBeenCalledWith('t.status = :status', { status: 'COMPLETED' });
            expect(res.summary).toEqual({
                total_count: 2,
                income_total: 300000,
                expense_total: 120000,
            });
        });

        it('validates allocateTransactions edge cases (empty ids, invalid target, missing target, missing rows, date race)', async () => {
            const { service, transRepo } = createHarness({ withPeriodService: true });

            await expect(service.allocateTransactions({ transactionIds: [], targetAccountId: 2 })).rejects.toThrow(BadRequestException);
            await expect(service.allocateTransactions({ transactionIds: [1], targetAccountId: 0 })).rejects.toThrow(BadRequestException);
            await expect(service.allocateTransactions({ transactionIds: [1], targetAccountId: 999 })).rejects.toThrow(NotFoundException);

            // Missing transaction row
            transRepo.find.mockResolvedValueOnce([{ id: 10, date: '2026-11-10' }]).mockResolvedValueOnce([]);
            await expect(service.allocateTransactions({ transactionIds: [10], targetAccountId: 2 })).rejects.toThrow(NotFoundException);

            // Date changed concurrently between initial read and lock
            transRepo.find
                .mockResolvedValueOnce([{ id: 10, date: '2026-11-10' }])
                .mockResolvedValueOnce([{ id: 10, date: '2026-11-11' }]);
            await expect(service.allocateTransactions({ transactionIds: [10], targetAccountId: 2 })).rejects.toThrow(BadRequestException);
        });

        it('returns [] when activityLogRepo missing and clamps limit in getAllocationLogs', async () => {
            const noLog = createHarness({ withActivityLog: false });
            await expect(noLog.service.getAllocationLogs()).resolves.toEqual([]);

            const withLog = createHarness();
            await withLog.service.getAllocationLogs(999);
            expect(withLog.activityLogRepo.find).toHaveBeenCalledWith(
                expect.objectContaining({ take: 200 }),
            );
        });
    });
});
