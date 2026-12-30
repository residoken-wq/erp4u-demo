import { aggregateBuilder } from './finance-aggregate.mock';
import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { RbacGuard } from '../../auth/rbac.guard';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { CustomersController } from '../../customers/customers.controller';
import { CustomersService } from '../../customers/customers.service';
import { CustomerType } from '../../customers/customer.entity';
import { SalesService } from '../../sales/sales.service';
import { PublicController } from '../../public/public.controller';
import { FinanceController } from '../finance.controller';
import { FinanceService } from '../finance.service';
import { AccountingPeriodService } from '../accounting-periods.service';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { Transaction } from '../transaction.entity';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { summarizeOrderPayments, toSafePortalPaymentDto } from '../order-payment';
import { ACCOUNTING_PERIOD_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';

describe('FIN-REVIEW3 Regressions (Issues A–H)', () => {
  it.each([
    ['INCOME', '[ĐẶT CỌC] Ghi chú', 'DEPOSIT'],
    ['INCOME', '[TẤT TOÁN] Ghi chú', 'FINAL'],
    ['INCOME', '[THANH TOÁN] Ghi chú', 'PAYMENT'],
    ['INCOME', 'Ghi chú [ĐẶT CỌC]', 'PAYMENT'],
    ['INCOME', undefined, 'PAYMENT'],
    ['EXPENSE', '[ĐẶT CỌC] Ghi chú', 'REFUND'],
  ] as const)('classifies portal payment %s %s as %s', (type, description, kind) => {
    const dto = toSafePortalPaymentDto({ type, description });
    expect(dto.payment_kind).toBe(kind);
    expect(dto).not.toHaveProperty('description');
    expect(toSafePortalPaymentDto(dto)).toEqual(dto);
  });

  describe('Issue A: Block Credit writes via SALES and filter nested customer DTO in SO responses', () => {
    it('ignores credit_balance and current_debt on CustomersService.create/update and strips credit_balance in controller responses', async () => {
      const storedCustomer: any = {
        id: 15,
        code: 'KH-15',
        name: 'Khách hàng Demo 01',
        type: CustomerType.CUSTOMER,
        credit_limit: 1000000,
        current_debt: 250000,
        credit_balance: 500000,
        contacts: [],
      };
      const customerRepo: any = {
        findOne: jest.fn(async ({ where }: any) => {
          if (where?.id === 15) return storedCustomer;
          return null;
        }),
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => ({ id: 16, ...d })),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        })),
      };
      const contactRepo: any = {
        create: jest.fn((c: any) => ({ ...c })),
        delete: jest.fn().mockResolvedValue({ affected: 0 }),
      };
      customerRepo.manager = {
        transaction: async (work: any) => work({
          getRepository: (entity: any) => entity?.name === 'Customer' ? customerRepo : contactRepo,
        }),
      };
      const service = new CustomersService(
        customerRepo,
        contactRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { getValue: jest.fn().mockResolvedValue('warn') } as any,
      );

      const created = await service.create({
        code: 'KH-NEW',
        name: 'Khách hàng Demo 02',
        credit_balance: 9999999,
        current_debt: 8888888,
      });
      expect(created.credit_balance).toBe(0);
      expect(created.current_debt).toBe(0);

      const updated = await service.update(15, {
        name: 'Khách hàng Demo 01 Updated',
        credit_balance: 9999999,
        current_debt: 0,
      });
      expect(updated.name).toBe('Khách hàng Demo 01 Updated');
      expect(updated.credit_balance).toBe(500000);
      expect(updated.current_debt).toBe(250000);

      const permRepo = {
        find: jest.fn().mockResolvedValue([{ group_id: 7, module_code: 'SALES', can_view: true, can_update: true }]),
      } as any;
      const permCache = new PermissionCacheService(permRepo);
      const ctrl = new CustomersController(service, permCache);
      const resCtrl: any = await ctrl.update(
        15,
        { name: 'Khách hàng Demo 01 Updated', credit_balance: 9999999 },
        { user: { groupId: 7 } },
      );
      expect(resCtrl.credit_balance).toBeUndefined();
    });

    it('sanitizes order.customer in SalesService.findOne and findAll to exclude credit_balance and internal CRM fields', async () => {
      const rawOrder = {
        id: 1,
        order_code: 'SO-A-01',
        total_amount: 500000,
        customer: {
          id: 15,
          code: 'KH-15',
          name: 'Khách hàng Demo 01',
          phone: '0900000001',
          credit_balance: 500000,
          credit_limit: 10000000,
          current_debt: 200000,
          portrait_notes: 'Internal note',
          bod_follow_up: { flag: true },
          history: [{ note: 'Old' }],
        },
        items: [],
      };
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(rawOrder),
        setFindOptions: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([rawOrder]),
      };
      const orderRepo: any = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn().mockResolvedValue([rawOrder]),
      };
      const transRepo: any = {
        find: jest.fn().mockResolvedValue([]),
      };
      const salesService = Object.assign(Object.create(SalesService.prototype), {
        orderRepo,
        transRepo,
      }) as SalesService;

      const one = await salesService.findOne('SO-A-01');
      expect((one.customer as any).name).toBe('Khách hàng Demo 01');
      expect((one.customer as any).phone).toBe('0900000001');
      expect((one.customer as any).credit_balance).toBeUndefined();
      expect((one.customer as any).credit_limit).toBeUndefined();
      expect((one.customer as any).current_debt).toBeUndefined();
      expect((one.customer as any).portrait_notes).toBeUndefined();
      expect((one.customer as any).bod_follow_up).toBeUndefined();
      expect((one.customer as any).history).toBeUndefined();

      const list = await salesService.findAll();
      expect((list[0].customer as any).credit_balance).toBeUndefined();
    });
  });

  describe('Issue B: Portal & Quote payment DTOs and PublicController allowlist', () => {
    it('returns safe payment DTOs without cash_account, notes or attachments in getQuoteByUuid and getPortalQuote', async () => {
      const rawOrder: any = {
        id: 2,
        uuid: 'quote-uuid-b',
        order_code: 'SO-B-01',
        status: 'SO_PENDING',
        total_amount: 300000,
        total_cost: 120000,
        portal_view_logs: [{ ip: '10.0.0.1' }],
        bod_follow_up: { internal: true },
        customer: {
          id: 10,
          name: 'Khách hàng Demo 01',
          phone: '0900000001',
          credit_balance: 90000,
          credit_limit: 5000000,
          portrait_notes: 'Secret',
        },
        items: [
          {
            sku: 'SKU-1',
            quantity: 1,
            unit_price: 300000,
            subtotal: 300000,
            internal_note: 'Internal margin note',
            product: { name: 'Áo mẫu', cost_price: 120000, unit: 'cái' },
          },
        ],
        deliveries: [
          { id: 1, code: 'PXK-1', status: 'DELIVERED', shipping_cost: 55000, is_freeship: true },
        ],
        comments: [],
      };
      const rawTx: any = {
        id: 91,
        date: '2026-12-01',
        created_at: new Date('2026-12-01T10:00:00Z'),
        type: 'INCOME',
        status: 'COMPLETED',
        amount: 100000,
        cash_account_id: 3,
        cash_account: { id: 3, code: 'VCB', account_number: '123456789' },
        description: '[ĐẶT CỌC] Ghi chú nội bộ nhạy cảm',
        accounting_note: 'Ghi chú kế toán',
        attachments: ['/uploads/internal-receipt.png'],
        vat_invoice_url: '/uploads/vat.pdf',
        allocations: [{ refCode: 'SO-B-01', amount: 100000 }],
      };

      const orderRepo: any = { findOne: jest.fn().mockResolvedValue(rawOrder) };
      const transRepo: any = { find: jest.fn().mockResolvedValue([rawTx]) };
      const productsService: any = {
        findOneBySku: jest.fn(),
        populateComboDescriptions: jest.fn(),
      };
      const salesService = Object.assign(Object.create(SalesService.prototype), {
        orderRepo,
        transRepo,
        productsService,
        updateViewLogs: jest.fn(),
      }) as SalesService;

      const quote: any = await salesService.getQuoteByUuid('quote-uuid-b');
      expect(quote.payments).toHaveLength(1);
      expect(quote.payments[0]).toEqual({
        id: 91,
        date: '2026-12-01',
        created_at: rawTx.created_at,
        type: 'INCOME',
        payment_kind: 'DEPOSIT',
        status: 'COMPLETED',
        amount: 100000,
      });
      expect(quote.payments[0].cash_account_id).toBeUndefined();
      expect(quote.payments[0].cash_account).toBeUndefined();
      expect(quote.payments[0].description).toBeUndefined();
      expect(quote.payments[0].accounting_note).toBeUndefined();
      expect(quote.payments[0].attachments).toBeUndefined();
      expect(quote.payments[0].allocations).toBeUndefined();
      expect(quote.customer.credit_balance).toBeUndefined();
      expect(quote.customer.portrait_notes).toBeUndefined();

      const publicCtrl = new PublicController(
        { findOne: jest.fn().mockResolvedValue(null) } as any,
        salesService,
        { getCompanyConfig: jest.fn().mockResolvedValue({}) } as any,
        {} as any,
        undefined,
        undefined,
      );
      const portalRes: any = await publicCtrl.getPortalQuote('quote-uuid-b', {
        headers: {},
        connection: { remoteAddress: '127.0.0.1' },
      });
      expect(portalRes.total_cost).toBeUndefined();
      expect(portalRes.portal_view_logs).toBeUndefined();
      expect(portalRes.bod_follow_up).toBeUndefined();
      expect(portalRes.items[0].internal_note).toBeUndefined();
      expect(portalRes.items[0].product.cost_price).toBeUndefined();
      expect(portalRes.deliveries[0].shipping_cost).toBeUndefined();
      expect(portalRes.deliveries[0].is_freeship).toBeUndefined();
      expect(portalRes.payments[0].cash_account_id).toBeUndefined();
      expect(portalRes.payments[0].description).toBeUndefined();
      expect(portalRes.payments[0].payment_kind).toBe('DEPOSIT');
      expect(portalRes.payments[0].attachments).toBeUndefined();
    });
  });

  describe('Issue C: FinanceController.fixMapping requires FINANCE:update', () => {
    it('blocks FINANCE:create-only user without FINANCE:update and allows FINANCE:update user', async () => {
      const reflector = new Reflector();
      const build = (perms: any[]) => {
        const permRepo = {
          find: jest.fn().mockResolvedValue(perms),
          findOne: jest.fn(async ({ where }: any) => perms.find((p) => p.module_code === where.module_code) ?? null),
        } as any;
        const permCache = new PermissionCacheService(permRepo);
        return {
          permissionsGuard: new PermissionsGuard(reflector, permRepo, {} as any),
          rbacGuard: new RbacGuard(
            reflector,
            { verify: () => ({ sub: 1 }) } as any,
            { get: async () => 'ENFORCE' } as any,
            { record: async () => undefined } as any,
            permCache,
            { validate: async () => ({ id: 1, groupId: 9 }) } as any,
          ),
        };
      };
      const ctx = {
        getClass: () => FinanceController,
        getHandler: () => FinanceController.prototype.fixMapping,
        switchToHttp: () => ({
          getRequest: () => ({
            user: { id: 1, groupId: 9 },
            headers: { authorization: 'Bearer tok' },
            method: 'POST',
            originalUrl: '/api/finance/payment/fix-mapping',
            baseUrl: '',
            route: { path: '/payment/fix-mapping' },
            ip: '127.0.0.1',
          }),
        }),
      } as unknown as ExecutionContext;

      const createOnly = build([{ group_id: 9, module_code: 'FINANCE', can_view: true, can_create: true, can_update: false }]);
      await expect(createOnly.permissionsGuard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
      await expect(createOnly.rbacGuard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });

      const updater = build([{ group_id: 9, module_code: 'FINANCE', can_view: true, can_update: true }]);
      await expect(updater.permissionsGuard.canActivate(ctx)).resolves.toBe(true);
      await expect(updater.rbacGuard.canActivate(ctx)).resolves.toBe(true);
    });
  });

  describe('Issue D: createBulkPoPayment rejects missing allocations, mismatches, and unknown POs', () => {
    function setupBulkPoFinance(initialPos: any[]) {
      const committed = new Map<number, any>(initialPos.map((p) => [p.id, { supplier_id: 1, ...p }]));
      let staged = new Map<number, any>();
      const poRepo: any = {
        findOne: jest.fn(async ({ where }: any) => {
          const pool = staged.size ? [...staged.values()] : [...committed.values()];
          return pool.find((p) => (where?.id ? p.id === where.id : p.po_code === where?.po_code)) ?? null;
        }),
        save: jest.fn(async (row: any) => {
          staged.set(row.id, { ...row });
          return row;
        }),
      };
      const purchasing = Object.assign(Object.create(PurchasingService.prototype), {
        poRepo,
        purchaseReturnsService: {
          getPurchaseReversalBalance: async (id: number) => ({ received_payable_amount: staged.get(id).total_amount }),
        },
      });
      const transRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        findOne: jest.fn().mockResolvedValue(null),
        find: jest.fn(async () => []),
        save: jest.fn(async (d: any) => ({ id: 700, ...d })),
        manager: {
          transaction: jest.fn(async (cb: any) => {
            staged = new Map([...committed.entries()].map(([id, row]) => [id, { ...row }]));
            const manager = {
              getRepository: (entity: any) => (entity === PurchaseOrder ? poRepo : transRepo),
            };
            const res = await cb(manager);
            committed.clear();
            for (const [id, row] of staged.entries()) committed.set(id, row);
            return res;
          }),
        },
      };
      const finance = new FinanceService(
        transRepo,
        {} as any,
        {} as any,
        {} as any,
        purchasing,
        {} as any,
        {} as any,
      );
      return { finance, transRepo, poRepo, committed };
    }

    it('rejects multi-PO payment without allocations, mismatched sum, non-positive split, and missing PO without mutating POs', async () => {
      const { finance, transRepo, committed } = setupBulkPoFinance([
        { id: 1, po_code: 'PO-01', status: POStatus.ORDERED, type: POType.MATERIAL, total_amount: 100, paid_amount: 0 },
        { id: 2, po_code: 'PO-02', status: POStatus.ORDERED, type: POType.MATERIAL, total_amount: 100, paid_amount: 0 },
      ]);

      await expect(
        finance.createBulkPoPayment({ client_request_id: 'golive-createBulkPoPayment-1', po_ids: [1, 2], amount: 100, date: '2026-12-02' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        finance.createBulkPoPayment({
          client_request_id: 'golive-createBulkPoPayment-2',
          allocations: [{ po_id: 1, amount: 40 }, { po_id: 2, amount: 50 }],
          amount: 100,
          date: '2026-12-02',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        finance.createBulkPoPayment({
          client_request_id: 'golive-createBulkPoPayment-3',
          allocations: [{ po_id: 1, amount: 0 }],
          amount: 100,
          date: '2026-12-02',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        finance.createBulkPoPayment({
          client_request_id: 'golive-createBulkPoPayment-4',
          allocations: [{ po_id: 1, amount: 60 }, { poCode: 'PO-MISSING', amount: 40 }],
          amount: 100,
          date: '2026-12-02',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(committed.get(1).paid_amount).toBe(0);
      expect(committed.get(2).paid_amount).toBe(0);
      expect(transRepo.save).not.toHaveBeenCalled();

      const validTx = await finance.createBulkPoPayment({
        client_request_id: 'golive-createBulkPoPayment-5',
        allocations: [{ po_id: 1, amount: 60 }, { po_id: 2, amount: 40 }],
        amount: 100,
        date: '2026-12-02',
      });
      expect(validTx.amount).toBe(100);
      expect(committed.get(1).paid_amount).toBe(60);
      expect(committed.get(2).paid_amount).toBe(40);
    });

    it.each([0, 123.45])('reverses a legacy pooled voucher with %s paid directly to the parent', async (directPayment) => {
      const children = [33333, 33333, 33334].map((paid_amount, index) => ({
        id: index + 2,
        po_code: `PO-DEMO-${index + 2}`,
        type: POType.MATERIAL,
        status: POStatus.ORDERED,
        total_amount: 100000,
        paid_amount,
      }));
      const { finance, transRepo, committed } = setupBulkPoFinance([
        {
          id: 1, po_code: 'PO-DEMO-1', type: POType.POOLED, status: POStatus.ORDERED,
          total_amount: 300000, paid_amount: 100000 + directPayment, child_pos: children,
        },
        ...children,
      ]);
      transRepo.findOne = jest.fn().mockResolvedValue({
        id: 700, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'BULK_PURCHASE',
        amount: 100000, allocations: [{ po_id: 1, amount: 100000 }],
      });
      transRepo.delete = jest.fn().mockResolvedValue({ affected: 1 });

      await finance.deleteTransaction(700);

      expect(children.map(({ id }) => committed.get(id).paid_amount)).toEqual([0, 0, 0]);
      expect(committed.get(1).paid_amount).toBe(directPayment);
      expect(transRepo.delete).toHaveBeenCalledWith(700);
    });
    it('reverses a legacy pooled voucher split with rounded ratios by child totals', async () => {
      // Legacy split of 100.001 by child totals 200k/100k/100k: round(50000.5)=50001, round(25000.25)=25000, last=25000
      const children = [[200000, 50001], [100000, 25000], [100000, 25000]].map(([total_amount, paid_amount], index) => ({
        id: index + 2,
        po_code: `PO-DEMO-${index + 2}`,
        type: POType.MATERIAL,
        status: POStatus.ORDERED,
        total_amount,
        paid_amount,
      }));
      const { finance, transRepo, committed } = setupBulkPoFinance([
        {
          id: 1, po_code: 'PO-DEMO-1', type: POType.POOLED, status: POStatus.ORDERED,
          total_amount: 400000, paid_amount: 100001, child_pos: children,
        },
        ...children,
      ]);
      transRepo.findOne = jest.fn().mockResolvedValue({
        id: 701, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'BULK_PURCHASE',
        amount: 100001, allocations: [{ po_id: 1, amount: 100001 }],
      });
      transRepo.delete = jest.fn().mockResolvedValue({ affected: 1 });

      await finance.deleteTransaction(701);

      expect(children.map(({ id }) => committed.get(id).paid_amount)).toEqual([0, 0, 0]);
      expect(committed.get(1).paid_amount).toBe(0);
    });
  });

  describe('Issues E & F: Unified SO paid/refund & multi-line allocation calculation', () => {
    it('subtracts completed SALES_REFUND and sums multiple allocation rows for the same SO consistently', async () => {
      const txs: any[] = [
        {
          id: 1,
          type: 'INCOME',
          status: 'COMPLETED',
          date: '2026-12-01',
          amount: 100,
          reference_type: 'SALES',
          reference_code: 'BULK-SO',
          allocations: [
            { refCode: 'SO-EF-1', amount: 60 },
            { refCode: 'SO-EF-1', amount: 40 },
          ],
        },
        {
          id: 2,
          type: 'EXPENSE',
          status: 'COMPLETED',
          date: '2026-12-02',
          amount: 20,
          reference_type: 'SALES_REFUND',
          reference_code: 'SO-EF-1',
        },
        {
          id: 3,
          type: 'EXPENSE',
          status: 'COMPLETED',
          date: '2026-12-02',
          amount: 15,
          reference_type: 'SHIPPING',
          reference_code: 'SO-EF-1',
        },
      ];

      expect(summarizeOrderPayments(txs, 'SO-EF-1').paid_amount).toBe(80);

      const transRepo: any = { createQueryBuilder: aggregateBuilder(txs), find: jest.fn().mockResolvedValue(txs) };
      const orderRepo: any = {
        find: jest.fn().mockResolvedValue([
          { id: 1, order_code: 'SO-EF-1', order_date: '2026-12-01', status: 'DELIVERED', total_amount: 150, items: [] },
        ]),
        findOne: jest.fn().mockResolvedValue({ id: 1, order_code: 'SO-EF-1', total_amount: 150 }),
      };

      const salesService = Object.assign(Object.create(SalesService.prototype), { transRepo, orderRepo }) as SalesService;
      const summary = await salesService.getPaymentSummary('SO-EF-1');
      expect(summary.paid_amount).toBe(80);

      const history = await salesService.getPaymentHistory('SO-EF-1');
      expect(history[0].allocated_amount).toBe(100);

      const finance = new FinanceService(
        transRepo,
        {} as any,
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
        { getCostBreakdowns: jest.fn().mockResolvedValue({}) } as any,
      );
      const profitList = await finance.getSOProfitList();
      expect(profitList[0].real_income).toBe(80);
      expect(profitList[0].real_expense).toBe(15);
      expect(profitList[0].profit).toBe(65);
    });
  });

  describe('Issue G: Coordinator lock serializes period creation/writes against lockPeriod/reopenPeriod', () => {
    it('acquires shared coordinator lock on period checks and exclusive coordinator lock on lockPeriod/reopenPeriod, preventing race across missing 2026-10', async () => {
      const committedPeriods: AccountingPeriod[] = [];
      const committedTxs: Transaction[] = [];

      // Simulate shared/exclusive coordinator lock + READ COMMITTED snapshot visibility per transaction
      let exclusiveHolder: string | null = null;
      const sharedHolders = new Set<string>();
      const waiters: Array<() => void> = [];
      const notify = () => {
        const pending = waiters.splice(0, waiters.length);
        for (const wake of pending) wake();
      };
      const acquireLock = async (txId: string, mode: 'shared' | 'exclusive') => {
        while (
          mode === 'exclusive'
            ? (exclusiveHolder && exclusiveHolder !== txId) || [...sharedHolders].some((id) => id !== txId)
            : exclusiveHolder && exclusiveHolder !== txId
        ) {
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
        if (mode === 'exclusive') exclusiveHolder = txId;
        else sharedHolders.add(txId);
      };
      const releaseLock = (txId: string) => {
        if (exclusiveHolder === txId) exclusiveHolder = null;
        sharedHolders.delete(txId);
        notify();
      };

      const makeScopedManager = (txId: string, localPeriods: AccountingPeriod[], localTxs: Transaction[]) => {
        const periodRepo: any = {
          find: jest.fn(async (opts?: any) => {
            const visible = [
              ...committedPeriods.filter((cp) => !localPeriods.some((lp) => lp.period_key === cp.period_key)),
              ...localPeriods,
            ];
            return visible.filter((p) => !opts?.where?.status || p.status === opts.where.status);
          }),
          findOne: jest.fn(async ({ where }: any) => {
            const visible = [
              ...localPeriods,
              ...committedPeriods.filter((cp) => !localPeriods.some((lp) => lp.period_key === cp.period_key)),
            ];
            return visible.find((p) => p.period_key === where.period_key) ?? null;
          }),
          create: jest.fn((d: any) => ({ ...d })),
          save: jest.fn(async (p: any) => {
            const idx = localPeriods.findIndex((lp) => lp.period_key === p.period_key);
            if (idx >= 0) localPeriods[idx] = { ...p };
            else localPeriods.push({ ...p });
            return p;
          }),
        };
        const txRepo: any = {
          find: jest.fn(async () => [...committedTxs, ...localTxs]),
        };
        return {
          query: jest.fn(async (sql: string, params?: any[]) => {
            if (sql.includes('pg_advisory_xact_lock_shared')) {
              expect(sql).toBe("SELECT pg_advisory_xact_lock_shared($1::int4, hashtext(current_schema() || ':' || $2))");
              expect(params).toEqual([ACCOUNTING_PERIOD_LOCK_NAMESPACE, 'accounting_periods']);
              await acquireLock(txId, 'shared');
            } else if (sql.includes('pg_advisory_xact_lock')) {
              expect(sql).toBe("SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))");
              expect(params).toEqual([ACCOUNTING_PERIOD_LOCK_NAMESPACE, 'accounting_periods']);
              await acquireLock(txId, 'exclusive');
            } else if (sql.includes('INSERT INTO "accounting_periods"') && params) {
              const [period_key, year, month] = params;
              const exists =
                localPeriods.some((p) => p.period_key === period_key) ||
                committedPeriods.some((p) => p.period_key === period_key);
              if (!exists) {
                localPeriods.push({ id: localPeriods.length + committedPeriods.length + 1, period_key, year, month, status: 'OPEN' } as any);
              }
            }
            return [];
          }),
          getRepository: (entity: any) =>
            entity === AccountingPeriod ? periodRepo : entity === Transaction ? txRepo : { find: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue(null), create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) },
        };
      };

      const rootPeriodRepo: any = {
        find: jest.fn(async () => [...committedPeriods]),
        findOne: jest.fn(async ({ where }: any) => committedPeriods.find((p) => p.period_key === where.period_key) ?? null),
        manager: {
          transaction: jest.fn(async (cb: any) => {
            const txId = `tx-${Math.random()}`;
            const localPeriods: AccountingPeriod[] = [];
            const localTxs: Transaction[] = [];
            try {
              const res = await cb(makeScopedManager(txId, localPeriods, localTxs));
              for (const lp of localPeriods) {
                const idx = committedPeriods.findIndex((cp) => cp.period_key === lp.period_key);
                if (idx >= 0) committedPeriods[idx] = lp;
                else committedPeriods.push(lp);
              }
              committedTxs.push(...localTxs);
              return res;
            } finally {
              releaseLock(txId);
            }
          }),
        },
      };

      const service = new AccountingPeriodService(rootPeriodRepo, {} as any, { find: jest.fn(async () => [...committedTxs]) } as any);

      // Transaction A starts writing 2026-10 (row 2026-10 does not exist yet!) and holds shared lock before committing
      let commitA!: () => void;
      const txADone = (async () => {
        const txId = 'tx-A';
        const localPeriods: AccountingPeriod[] = [];
        const localTxs: Transaction[] = [];
        const mgrA = makeScopedManager(txId, localPeriods, localTxs);
        try {
          await service.assertPeriodOpenForDate('2026-10-15', mgrA as any);
          // Hold transaction open while tx B tries to lock 2026-11
          await new Promise<void>((resolve) => { commitA = resolve; });
          localTxs.push({ id: 100, date: '2026-10-15', type: 'INCOME', status: 'COMPLETED', amount: 500000 } as any);
          committedPeriods.push(...localPeriods);
          committedTxs.push(...localTxs);
        } finally {
          releaseLock(txId);
        }
      })();

      await new Promise((r) => setTimeout(r, 15));
      // B attempts to lock 2026-11 while A is in-flight on 2026-10
      const txB = service.lockPeriod('2026-11', {});
      await new Promise((r) => setTimeout(r, 15));
      // Release/commit A -> B wakes up, sees committed 2026-10 OPEN & tx, and MUST reject lockPeriod('2026-11')!
      commitA();
      await txADone;
      await expect(txB).rejects.toThrow(/2026-10/);
    });
  });

  describe('Issue H: Pooled PO fractional cent distribution, child history, and exact reversal', () => {
    it('preserves fractional cents across sequential payments (1.02 then 1), matches child history, and restores exact balances on reversal', async () => {
      const parentPo: any = {
        id: 1,
        po_code: 'PO-POOL-H',
        supplier_id: 1,
        type: POType.POOLED,
        status: POStatus.ORDERED,
        total_amount: 200,
        paid_amount: 0,
      };
      const child1: any = { id: 2, po_code: 'PO-H-1', supplier_id: 1, parent_po_id: 1, parent_po: parentPo, status: POStatus.ORDERED, total_amount: 100, paid_amount: 0 };
      const child2: any = { id: 3, po_code: 'PO-H-2', supplier_id: 1, parent_po_id: 1, parent_po: parentPo, status: POStatus.ORDERED, total_amount: 100, paid_amount: 0 };
      parentPo.child_pos = [child1, child2];
      const byId = new Map<number, any>([[1, parentPo], [2, child1], [3, child2]]);
      const savedTxs: any[] = [];
      let nextTxId = 1;

      const poRepo: any = {
        findOne: jest.fn(async ({ where }: any) => {
          const row = where?.id ? byId.get(where.id) : where?.po_code === 'PO-POOL-H' ? parentPo : null;
          return row ?? null;
        }),
        save: jest.fn(async (row: any) => row),
      };
      const purchasing = Object.assign(Object.create(PurchasingService.prototype), {
        poRepo,
        purchaseReturnsService: { getPurchaseReversalBalance: async (id: number) => ({
          received_payable_amount: byId.get(id).total_amount, returned_payable_amount: 0,
        }) },
      });
      const transRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => {
          const row = { id: nextTxId++, status: 'COMPLETED', ...d };
          const existing = savedTxs.findIndex(t => t.id === row.id);
          if (existing < 0) savedTxs.push(row);
          else savedTxs[existing] = row;
          return row;
        }),
        findOne: jest.fn(async ({ where }: any) => savedTxs.find((t) => t.id === where.id) ?? null),
        find: jest.fn(async () => []),
        delete: jest.fn(async (id: number) => {
          const idx = savedTxs.findIndex((t) => t.id === id);
          if (idx >= 0) savedTxs.splice(idx, 1);
          return { affected: 1 };
        }),
        manager: {
          transaction: jest.fn(async (cb: any) =>
            cb({
              getRepository: (entity: any) =>
                entity === PurchaseOrder ? poRepo : entity === Transaction ? transRepo : { findOne: jest.fn().mockResolvedValue(null) },
            }),
          ),
        },
      };
      const finance = new FinanceService(transRepo, {} as any, {} as any, {} as any, purchasing, {} as any, {} as any);

      child1.total_amount = child2.total_amount = 50;
      parentPo.total_amount = 100;
      child2.supplier_id = 2;
      await expect(finance.createBulkPoPayment({
        client_request_id: 'golive-po-pooled-mixed-supplier',
        allocations: [{ po_id: 1, amount: 1 }],
        amount: 1,
      })).rejects.toMatchObject({ status: 400 });
      expect(savedTxs).toHaveLength(0);
      child2.supplier_id = 1;
      const draft = await finance.createBulkPoPayment({
        client_request_id: 'golive-createBulkPoPayment-6',
        allocations: [{ po_id: 1, amount: 1 }],
        amount: 1,
        date: '2026-12-02',
        status: 'DRAFT',
      });
      await finance.approveTransaction(draft.id, {});
      expect(savedTxs.find(t => t.id === draft.id).allocations[0].child_allocations)
        .toEqual([
          { po_id: 2, poCode: 'PO-H-1', amount: 0.5 },
          { po_id: 3, poCode: 'PO-H-2', amount: 0.5 },
        ]);
      expect([parentPo.paid_amount, child1.paid_amount, child2.paid_amount]).toEqual([1, 0.5, 0.5]);
      await finance.deleteTransaction(draft.id);
      expect([parentPo.paid_amount, child1.paid_amount, child2.paid_amount]).toEqual([0, 0, 0]);

      // 1. Apply 1.02
      const tx1 = await finance.createBulkPoPayment({
        client_request_id: 'golive-createBulkPoPayment-7',
        allocations: [{ po_id: 1, poCode: 'PO-POOL-H', amount: 1.02 }],
        amount: 1.02,
        date: '2026-12-02',
      });
      expect(parentPo.paid_amount).toBe(1.02);
      expect(child1.paid_amount).toBe(0.51);
      expect(child2.paid_amount).toBe(0.51);
      expect(tx1.allocations[0].child_allocations).toEqual([
        { po_id: 2, poCode: 'PO-H-1', amount: 0.51 },
        { po_id: 3, poCode: 'PO-H-2', amount: 0.51 },
      ]);

      // 2. Apply 1 (integer) — must NOT round 0.51 away!
      await finance.createBulkPoPayment({
        client_request_id: 'golive-createBulkPoPayment-8',
        allocations: [{ po_id: 1, poCode: 'PO-POOL-H', amount: 1 }],
        amount: 1,
        date: '2026-12-02',
      });
      expect(parentPo.paid_amount).toBe(2.02);
      expect(child1.paid_amount).toBe(1.01);
      expect(child2.paid_amount).toBe(1.01);

      // 3. Reverse tx1 (1.02) — child balances must return to 0.50 each, parent to 1.00
      await finance.deleteTransaction(tx1.id);
      expect(parentPo.paid_amount).toBe(1);
      expect(child1.paid_amount).toBe(0.5);
      expect(child2.paid_amount).toBe(0.5);

      // 4. Child history for legacy 101 pooled voucher (no stored child_allocations) uses exact same distribution (50.5 + 50.5 = 101)
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn()
          .mockResolvedValueOnce([]) // direct for child1
          .mockResolvedValueOnce([{ id: 500, amount: 101, reference_code: 'PO-POOL-H', allocations: [{ poCode: 'PO-POOL-H', amount: 101 }] }])
          .mockResolvedValueOnce([]) // direct for child2
          .mockResolvedValueOnce([{ id: 500, amount: 101, reference_code: 'PO-POOL-H', allocations: [{ poCode: 'PO-POOL-H', amount: 101 }] }]),
      };
      poRepo.manager = { createQueryBuilder: jest.fn(() => qb) };

      const h1 = await purchasing.getPOPaymentHistory(2);
      const h2 = await purchasing.getPOPaymentHistory(3);
      expect(h1.history[0].allocated_amount).toBe(50.5);
      expect(h2.history[0].allocated_amount).toBe(50.5);
      expect(h1.history[0].allocated_amount + h2.history[0].allocated_amount).toBe(101);
    });
  });
});
