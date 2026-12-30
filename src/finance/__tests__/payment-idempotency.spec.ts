import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { FinanceController } from '../finance.controller';
import { Transaction } from '../transaction.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { PAYMENT_IDEMPOTENCY_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';
import { clientRequestFingerprint } from '../../common/utils/client-request-id.util';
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
      lockPaymentOrders: jest.fn(async (refs: { id?: number; code?: string }[]) => {
        const byRef = new Map();
        const locked = new Map();
        for (const ref of refs) {
          const po = pos.find(p => ref.id ? p.id === ref.id : p.po_code === ref.code);
          if (!po) continue;
          byRef.set(ref.id ? `id:${ref.id}` : `code:${ref.code}`, po);
          locked.set(po.id, po);
        }
        return { byRef, locked };
      }),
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
      resolveOpenAccountingDate: jest.fn(async (date: string) => ({ date })),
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
    it.each([{}, { client_request_id: '   ' }])('32-05A: rejects missing or blank PO payment IDs (%j)', async fields => {
      const { service, transRepo, savedTxs } = setupEnv();
      const error = { status: 400, message: 'Cần client_request_id để thanh toán đơn mua' };
      const bulk = jest.spyOn(service, 'createBulkPoPayment');
      await expect(service.createPOPayment({ ...fields, poCode: 'PO-001', amount: 100 })).rejects.toMatchObject(error);
      expect(bulk).not.toHaveBeenCalled();
      await expect(service.createBulkPoPayment({
        ...fields, po_ids: [10, 11], amount: 100,
        allocations: [{ po_id: 10, amount: 60 }, { po_id: 11, amount: 40 }],
      })).rejects.toMatchObject(error);
      expect(transRepo.manager.transaction).not.toHaveBeenCalled();
      expect(savedTxs).toHaveLength(0);
    });

    it.each(['COMPLETED', 'DRAFT'])('rejects mixed-supplier allocations for a %s voucher', async status => {
      const { service, pos, purchasingService, suppliersService, savedTxs } = setupEnv();
      pos[1].supplier_id = 8;
      await expect(service.createBulkPoPayment({
        supplier_id: 7,
        client_request_id: 'po-mixed-suppliers',
        status,
        amount: 200,
        allocations: [{ po_id: 10, amount: 100 }, { poCode: 'PO-002', amount: 100 }],
      })).rejects.toMatchObject({ status: 400 });
      await expect(service.createBulkPoPayment({
        supplier_id: 7,
        client_request_id: 'po-conflicting-references',
        status,
        amount: 100,
        allocations: [{ po_id: 10, poCode: 'PO-002', amount: 100 }],
      })).rejects.toMatchObject({ status: 400 });
      expect(purchasingService.updatePayments).not.toHaveBeenCalled();
      expect(suppliersService.adjustDebt).not.toHaveBeenCalled();
      expect(savedTxs).toHaveLength(0);
    });

    it('32-05B rejects a second supplier even when the voucher omits supplier_id', async () => {
      const { service, pos, purchasingService, suppliersService, transRepo } = setupEnv();
      Object.assign(pos[1], { supplier_id: 8, supplier: { id: 8, name: 'NCC Demo 02' } });
      await expect(service.createBulkPoPayment({
        client_request_id: 'demo-mixed-po',
        amount: 300,
        allocations: [{ poCode: 'PO-001', amount: 100 }, { po_id: 11, amount: 200 }],
      })).rejects.toMatchObject({
        status: 400, message: 'Đơn mua được phân bổ phải thuộc nhà cung cấp của phiếu chi',
      });
      expect(transRepo.save).not.toHaveBeenCalled();
      expect(purchasingService.updatePayments).not.toHaveBeenCalled();
      expect(suppliersService.adjustDebt).not.toHaveBeenCalled();
    });

    it('32-08 infers one supplier from allocations and debits the total once', async () => {
      const { service, pos, savedTxs, suppliersService } = setupEnv();
      await service.createTransaction({
        type: 'EXPENSE', reference_type: 'PURCHASE', amount: 300, status: 'COMPLETED',
        allocations: [{ po_id: 10, amount: 100 }, { poCode: 'PO-002', amount: 200 }],
      });
      expect(savedTxs).toMatchObject([{ supplier_id: 7, amount: 300 }]);
      expect(pos.map(po => po.paid_amount)).toEqual([100, 200]);
      expect(suppliersService.adjustDebt).toHaveBeenCalledTimes(1);
      expect(suppliersService.adjustDebt).toHaveBeenCalledWith(7, -300, expect.anything());
    });

    it('32-08 refuses an unknown PO without supplier_id before any write', async () => {
      const { service, transRepo, suppliersService, purchasingService } = setupEnv();
      await expect(service.createTransaction({
        type: 'EXPENSE', reference_type: 'PURCHASE', reference_code: 'PO-999', amount: 100, status: 'COMPLETED',
      })).rejects.toMatchObject({ status: 400, message: 'Phiếu chi mua hàng phải có đơn mua hoặc nhà cung cấp' });
      expect(transRepo.save).not.toHaveBeenCalled();
      expect(purchasingService.updatePayments).not.toHaveBeenCalled();
      expect(suppliersService.adjustDebt).not.toHaveBeenCalled();
    });

    it('uses the referenced PO supplier for a general purchase expense', async () => {
      const { service, suppliersService, purchasingService } = setupEnv();
      const payment = await service.createTransaction({
        type: 'EXPENSE', reference_type: 'PURCHASE', reference_code: 'PO-001', amount: 100, status: 'COMPLETED',
      });
      expect(payment.supplier_id).toBe(7);
      expect(suppliersService.adjustDebt).toHaveBeenCalledWith(7, -100, expect.anything());
      expect(purchasingService.updatePayments).toHaveBeenCalledTimes(1);
      await expect(service.createTransaction({
        type: 'EXPENSE', reference_type: 'PURCHASE', amount: 100, status: 'COMPLETED',
      })).rejects.toMatchObject({ status: 400 });
    });

    it('replays single PO payment on duplicate client_request_id without double-paying PO or supplier debt', async () => {
      const { service, transRepo, queryMock, purchasingService, suppliersService, savedTxs, pos } = setupEnv();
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
      expect(queryMock.mock.invocationCallOrder[0]).toBeLessThan(transRepo.findOne.mock.invocationCallOrder[0]);
      expect(savedTxs).toHaveLength(1);
      expect(purchasingService.updatePayments).toHaveBeenCalledTimes(1);
      expect(suppliersService.adjustDebt).toHaveBeenCalledTimes(1);
      expect(pos[0].paid_amount).toBe(300000);
    });

    it('replays a prior single-PO payment with a supplier inferred from the PO', async () => {
      const { service, savedTxs, purchasingService } = setupEnv();
      savedTxs.push({
        id: 90,
        type: 'EXPENSE',
        reference_type: 'PURCHASE',
        supplier_id: 7,
        partner_name: 'NCC Demo 01',
        client_request_id: 'legacy-po-key',
        client_request_fingerprint: clientRequestFingerprint({
          scope: 'PO_PAYMENT',
          status: 'COMPLETED',
          amountCents: 10000,
          date: null,
          reference_code: 'PO-001',
          note: null,
          vatCode: null,
          vatUrl: null,
          attachments: [],
          supplier_id: 7,
          partnerName: 'NCC Demo 01',
          cash_account_id: null,
          splits: [{ po_id: null, poCode: 'PO-001', amountCents: 10000 }],
        }),
      } as Transaction);
      const payload = { poCode: 'PO-001', amount: 100, client_request_id: 'legacy-po-key' };
      await expect(service.createPOPayment(payload)).resolves.toMatchObject({ id: 90 });
      await expect(service.createPOPayment({ ...payload, note: 'Nội dung demo khác' })).rejects.toMatchObject({ status: 409 });
      expect(purchasingService.updatePayments).not.toHaveBeenCalled();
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
      controller.createPayment({ refCode: 'SO-001', client_request_id: 'body-k' }, { headers: { 'x-client-request-id': 'hdr-k' }, hasGroupPermission: () => true, user });
      expect(mockService.createPayment).toHaveBeenCalledWith(
        { refCode: 'SO-001', client_request_id: 'body-k' },
        'hdr-k',
        user,
        expect.objectContaining({ financeUpdate: true }),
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
