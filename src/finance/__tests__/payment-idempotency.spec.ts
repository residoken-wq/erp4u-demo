import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { FinanceController } from '../finance.controller';
import { Transaction } from '../transaction.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { PAYMENT_IDEMPOTENCY_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';

describe('Finance Payment Idempotency (TASK IDEM1)', () => {
  function setupEnv(options?: { dbType?: string; ownerScope?: SalesOwnerScopeService }) {
    let nextId = 100;
    const savedTxs: Transaction[] = [];
    const orders: any[] = [
      { id: 1, order_code: 'SO-001', assigned_to_id: 17, status: SalesOrderStatus.SO_PENDING, total_amount: 500000, paid_amount: 0 },
    ];
    const pos: any[] = [
      { id: 10, po_code: 'PO-001', supplier_id: 7, supplier: { id: 7, name: 'NCC Demo 01' }, status: 'ORDERED', total_amount: 300000, paid_amount: 0 },
      { id: 11, po_code: 'PO-002', supplier_id: 7, supplier: { id: 7, name: 'NCC Demo 01' }, status: 'ORDERED', total_amount: 200000, paid_amount: 0 },
    ];

    const matchWhere = (row: any, where: any) => {
      if (!where) return true;
      return Object.entries(where).every(([k, v]) => row[k] === v);
    };

    const transRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => {
        const saved = d.id ? d : { id: nextId++, ...d };
        const idx = savedTxs.findIndex((t) => t.id === saved.id);
        if (idx >= 0) savedTxs[idx] = saved;
        else savedTxs.push(saved);
        return saved;
      }),
      find: jest.fn(async (opts?: any) => (opts?.where ? savedTxs.filter((t) => matchWhere(t, opts.where)) : [...savedTxs])),
      findOne: jest.fn(async ({ where }: any) => savedTxs.find((t) => matchWhere(t, where)) ?? null),
    };

    const orderRepo: any = {
      find: jest.fn(async () => orders),
      findOne: jest.fn(async ({ where }: any) => orders.find((o) => matchWhere(o, where)) ?? null),
      save: jest.fn(async (o) => o),
    };

    const queryMock = jest.fn().mockResolvedValue([]);
    const managerMock: any = {
      connection: { options: { type: options?.dbType ?? 'postgres' } },
      query: queryMock,
      getRepository: (entity: any) => (entity === Transaction ? transRepo : orderRepo),
    };
    transRepo.manager = {
      connection: { options: { type: options?.dbType ?? 'postgres' } },
      transaction: jest.fn(async (cb: any) => cb(managerMock)),
    };

    const purchasingService: any = {
      getPOByCode: jest.fn(async (code: string) => pos.find((p) => p.po_code === code) ?? null),
      getPOById: jest.fn(async (id: number) => pos.find((p) => p.id === id) ?? null),
      updatePayments: jest.fn(async (allocs: any[]) => {
        for (const a of allocs) {
          const po = pos.find((p) => (a.id ? p.id === a.id : p.po_code === a.code));
          if (po) po.paid_amount += Number(a.amount);
        }
        return { childAllocationsByRef: new Map() };
      }),
    };

    const suppliersService: any = {
      adjustDebt: jest.fn(async () => ({})),
    };

    const cashAccountsService: any = {
      resolveAccountForWrite: jest.fn(async (rawId: any) => (rawId != null ? Number(rawId) : 1)),
    };

    const accountingPeriodService: any = {
      assertPeriodOpenForDate: jest.fn(async (d?: any) => (typeof d === 'string' ? d : '2026-12-08')),
    };

    const service = new FinanceService(
      transRepo,
      {} as any,
      orderRepo,
      {} as any,
      purchasingService,
      suppliersService,
      {} as any,
      cashAccountsService,
      accountingPeriodService,
      undefined,
      undefined,
      undefined,
      undefined,
      options?.ownerScope,
    );

    return {
      service,
      transRepo,
      orderRepo,
      purchasingService,
      suppliersService,
      accountingPeriodService,
      queryMock,
      savedTxs,
      pos,
    };
  }

  describe('createPayment (SO receipt & draft)', () => {
    it('supports legacy calls without client_request_id without querying idempotency key', async () => {
      const { service, transRepo } = setupEnv();
      const res = await service.createPayment({
        refCode: 'SO-001',
        amount: 100000,
        date: '2026-12-08',
        cash_account_id: 2,
      });
      expect(res.id).toBe(100);
      expect(transRepo.findOne).not.toHaveBeenCalled();
    });

    it('rejects invalid client_request_id format with 400 BadRequestException', async () => {
      const { service } = setupEnv();
      await expect(
        service.createPayment({ refCode: 'SO-001', amount: 100000, client_request_id: 'bad key!' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createPayment({ refCode: 'SO-001', amount: 100000, client_request_id: 'A'.repeat(65) }),
      ).rejects.toThrow(BadRequestException);
    });

    it('replays existing COMPLETED SO receipt on duplicate client_request_id without creating a second transaction', async () => {
      const { service, transRepo, accountingPeriodService, queryMock, savedTxs } = setupEnv();
      const payload = {
        refCode: 'SO-001',
        amount: 150000,
        date: '2026-12-08',
        note: '[ĐẶT CỌC] Thu lần 1',
        customerName: 'Khách hàng Demo 01',
        cash_account_id: 2,
        status: 'COMPLETED',
        client_request_id: 'so-pay-1-abc123',
      };

      const first = await service.createPayment(payload);
      expect(first.id).toBe(100);
      expect(first.client_request_id).toBe('so-pay-1-abc123');
      expect(queryMock).toHaveBeenCalledWith(
        "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
        [PAYMENT_IDEMPOTENCY_LOCK_NAMESPACE, 'so-pay-1-abc123'],
      );

      // Even if period would fail later, replay returns before period check
      accountingPeriodService.assertPeriodOpenForDate.mockRejectedValueOnce(new BadRequestException('Kỳ đã khóa'));
      const second = await service.createPayment(payload);

      expect(second.id).toBe(first.id);
      expect(savedTxs).toHaveLength(1);
      expect(transRepo.save).toHaveBeenCalledTimes(1);
    });

    it('enforces current order visibility when replaying a receipt', async () => {
      const ownerScope = {
        predicate: jest.fn(async (actor: { id: number }) => ({
          parameters: { salesOwnerScopeActorId: actor.id },
        })),
      } as unknown as SalesOwnerScopeService;
      const { service, transRepo } = setupEnv({ ownerScope });
      const payload = { refCode: 'SO-001', amount: 100000, status: 'DRAFT', date: '2026-12-08' };
      const key = 'scoped-receipt-01';
      const owner = { id: 17 };

      const receipt = await service.createPayment(payload, key, owner);
      await expect(service.createPayment(payload, key, owner)).resolves.toMatchObject({ id: receipt.id });
      await expect(service.createPayment(payload, key, { id: 18 })).rejects.toThrow(NotFoundException);
      expect(transRepo.save).toHaveBeenCalledTimes(1);
    });

    it('replays existing DRAFT SO receipt on duplicate client_request_id', async () => {
      const { service, savedTxs } = setupEnv();
      const draftPayload = {
        refCode: 'SO-001',
        amount: 100000,
        date: '2026-12-08',
        status: 'DRAFT',
        cash_account_id: 2,
        client_request_id: 'so-draft-key-01',
      };

      const first = await service.createPayment(draftPayload);
      const second = await service.createPayment({ ...draftPayload }, 'so-draft-key-01');

      expect(first.status).toBe('DRAFT');
      expect(second.id).toBe(first.id);
      expect(savedTxs).toHaveLength(1);
    });

    it('throws 409 ConflictException when same client_request_id is reused with different payload or status', async () => {
      const { service, savedTxs } = setupEnv();
      await service.createPayment({
        refCode: 'SO-001',
        amount: 100000,
        date: '2026-12-08',
        status: 'DRAFT',
        cash_account_id: 2,
        client_request_id: 'so-key-conflict-1',
      });

      await expect(
        service.createPayment({
          refCode: 'SO-001',
          amount: 200000,
          date: '2026-12-08',
          status: 'DRAFT',
          cash_account_id: 2,
          client_request_id: 'so-key-conflict-1',
        }),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.createPayment({
          refCode: 'SO-001',
          amount: 100000,
          date: '2026-12-08',
          status: 'COMPLETED',
          cash_account_id: 2,
          client_request_id: 'so-key-conflict-1',
        }),
      ).rejects.toThrow(ConflictException);

      expect(savedTxs).toHaveLength(1);
    });
  });

  describe('createPOPayment & createBulkPoPayment', () => {
    it('replays single PO payment on duplicate client_request_id without double-paying PO or supplier debt', async () => {
      const { service, purchasingService, suppliersService, savedTxs, pos } = setupEnv();
      const payload = {
        poCode: 'PO-001',
        amount: 300000,
        date: '2026-12-08',
        note: '[TẤT TOÁN] Chi PO-001',
        cash_account_id: 2,
        client_request_id: 'po-single-key-01',
      };

      const first = await service.createPOPayment(payload);
      const second = await service.createPOPayment(payload);

      expect(second.id).toBe(first.id);
      expect(savedTxs).toHaveLength(1);
      expect(purchasingService.updatePayments).toHaveBeenCalledTimes(1);
      expect(suppliersService.adjustDebt).toHaveBeenCalledTimes(1);
      expect(pos[0].paid_amount).toBe(300000);
    });

    it('replays bulk PO payment on duplicate client_request_id even without explicit reference_code', async () => {
      const { service, purchasingService, suppliersService, savedTxs, pos } = setupEnv();
      const bulkPayload = {
        supplier_id: 7,
        partnerName: 'NCC Demo 01',
        po_ids: [10, 11],
        amount: 250000,
        date: '2026-12-08',
        note: 'Chi hàng loạt NCC',
        cash_account_id: 2,
        allocations: [
          { po_id: 10, poCode: 'PO-001', amount: 150000 },
          { po_id: 11, poCode: 'PO-002', amount: 100000 },
        ],
        client_request_id: 'bulk-po-key-01',
      };

      const first = await service.createBulkPoPayment(bulkPayload);
      const second = await service.createBulkPoPayment(bulkPayload);

      expect(second.id).toBe(first.id);
      expect(savedTxs).toHaveLength(1);
      expect(purchasingService.updatePayments).toHaveBeenCalledTimes(1);
      expect(suppliersService.adjustDebt).toHaveBeenCalledTimes(1);
      expect(pos[0].paid_amount).toBe(150000);
      expect(pos[1].paid_amount).toBe(100000);
    });

    it('throws 409 ConflictException when PO client_request_id is reused with different allocations or cross-endpoint', async () => {
      const { service } = setupEnv();
      await service.createBulkPoPayment({
        supplier_id: 7,
        po_ids: [10, 11],
        amount: 250000,
        date: '2026-12-08',
        cash_account_id: 2,
        allocations: [
          { po_id: 10, poCode: 'PO-001', amount: 150000 },
          { po_id: 11, poCode: 'PO-002', amount: 100000 },
        ],
        client_request_id: 'shared-idem-key-01',
      });

      await expect(
        service.createBulkPoPayment({
          supplier_id: 7,
          po_ids: [10, 11],
          amount: 250000,
          date: '2026-12-08',
          cash_account_id: 2,
          allocations: [
            { po_id: 10, poCode: 'PO-001', amount: 100000 },
            { po_id: 11, poCode: 'PO-002', amount: 150000 },
          ],
          client_request_id: 'shared-idem-key-01',
        }),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.createPayment({
          refCode: 'SO-001',
          amount: 250000,
          date: '2026-12-08',
          cash_account_id: 2,
          client_request_id: 'shared-idem-key-01',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('FinanceController x-client-request-id header extraction', () => {
    it('passes x-client-request-id header (preferred) or body client_request_id to FinanceService', () => {
      const mockService: any = {
        createPayment: jest.fn(),
        createPOPayment: jest.fn(),
        createBulkPoPayment: jest.fn(),
      };
      const controller = new FinanceController(mockService);

      const user = { id: 17 };
      controller.createPayment({ refCode: 'SO-001', client_request_id: 'body-k' }, { headers: { 'x-client-request-id': 'hdr-k' }, user });
      expect(mockService.createPayment).toHaveBeenCalledWith(
        { refCode: 'SO-001', client_request_id: 'body-k' },
        'hdr-k',
        user,
      );

      controller.createPOPayment({ poCode: 'PO-001', client_request_id: 'body-po' }, { headers: {} });
      expect(mockService.createPOPayment).toHaveBeenCalledWith(
        { poCode: 'PO-001', client_request_id: 'body-po' },
        'body-po',
      );

      controller.createBulkPOPayment({ allocations: [], amount: 100 }, { headers: { 'x-client-request-id': 'hdr-bulk' } });
      expect(mockService.createBulkPoPayment).toHaveBeenCalledWith(
        { allocations: [], amount: 100 },
        'hdr-bulk',
      );
    });
  });
});
