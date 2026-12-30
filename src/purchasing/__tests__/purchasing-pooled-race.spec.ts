import { ConflictException, NotFoundException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('PurchasingService.createPooledPO race condition (RACE-REST)', () => {
  function createTransactionalHarness() {
    let nextId = 100;
    const rows = new Map<number, any>([
      [
        10,
        {
          id: 10,
          po_code: 'PO-NPL-10',
          type: POType.MATERIAL,
          status: POStatus.DRAFT,
          supplier_id: 1,
          parent_po_id: null,
          total_amount: 100000,
          packing_list_details: [{ material_id: 1, material_name: 'Vai A', quantity: 10 }],
          delivery_info: { address: 'Kho 1' },
          outsourcing_delivery_info: null,
        },
      ],
      [
        20,
        {
          id: 20,
          po_code: 'PO-NPL-20',
          type: POType.MATERIAL,
          status: POStatus.DRAFT,
          supplier_id: 1,
          parent_po_id: null,
          total_amount: 250000,
          packing_list_details: [{ material_id: 1, material_name: 'Vai A', quantity: 15 }],
          delivery_info: null,
          outsourcing_delivery_info: null,
        },
      ],
      [
        30,
        {
          id: 30,
          po_code: 'PO-NPL-30',
          type: POType.MATERIAL,
          status: POStatus.DRAFT,
          supplier_id: 1,
          parent_po_id: null,
          total_amount: 50000,
          packing_list_details: null,
          delivery_info: null,
          outsourcing_delivery_info: null,
        },
      ],
    ]);

    const rowLocks = new Map<number, Promise<void>>();
    const lockOrderLog: number[] = [];

    const runWithRowLocks = async (cb: (manager: any) => Promise<any>) => {
      const txLocksHeld = new Set<number>();
      const txResolvers: Array<() => void> = [];

      const acquireLock = async (id: number) => {
        if (txLocksHeld.has(id)) return;
        while (rowLocks.has(id)) {
          await rowLocks.get(id);
        }
        let release!: () => void;
        const p = new Promise<void>((resolve) => {
          release = resolve;
        });
        rowLocks.set(id, p);
        txLocksHeld.add(id);
        txResolvers.push(() => {
          rowLocks.delete(id);
          release();
        });
      };

      // Track only rows modified by this transaction; uncommitted reads come from latest committed `rows`
      const staged = new Map<number, any>();

      const txPoRepo: any = {
        find: jest.fn(async (opts: any) => {
          await tick();
          const ids: number[] = opts?.where?.id?.value ?? [];
          return ids
            .map((id) => staged.get(id) ?? rows.get(id))
            .filter(Boolean)
            .map((r) => ({ ...r }));
        }),
        findOne: jest.fn(async (opts: any) => {
          const id = Number(opts?.where?.id);
          if (opts?.lock?.mode === 'pessimistic_write') {
            await acquireLock(id);
            lockOrderLog.push(id);
          }
          await tick();
          const row = staged.get(id) ?? rows.get(id);
          return row ? { ...row } : null;
        }),
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (entity: any) => {
          await tick();
          if (!entity.id) {
            entity.id = ++nextId;
          }
          staged.set(entity.id, { ...entity });
          return { ...entity };
        }),
        update: jest.fn(async (where: any, patch: any) => {
          await tick();
          const ids: number[] = where?.id?.value ?? (where?.id ? [where.id] : []);
          for (const id of ids) {
            const base = staged.get(id) ?? rows.get(id);
            if (base) staged.set(id, { ...base, ...patch });
          }
          return { affected: ids.length };
        }),
      };

      const txManager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === PurchaseOrder) return txPoRepo;
          return {};
        }),
      };

      try {
        const result = await cb(txManager);
        for (const [k, v] of staged.entries()) {
          rows.set(k, v);
        }
        return result;
      } finally {
        for (const release of txResolvers.reverse()) {
          release();
        }
      }
    };

    const poRepo: any = {
      find: jest.fn(async (opts: any) => {
        await tick();
        const ids: number[] = opts?.where?.id?.value ?? [];
        return Array.from(rows.values())
          .filter((r) => ids.includes(r.id))
          .map((r) => ({ ...r }));
      }),
      findOne: jest.fn(async (opts: any) => {
        const row = rows.get(Number(opts?.where?.id));
        return row ? { ...row } : null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        await tick();
        if (!entity.id) entity.id = ++nextId;
        rows.set(entity.id, { ...entity });
        return { ...entity };
      }),
      update: jest.fn(async (where: any, patch: any) => {
        await tick();
        const ids: number[] = where?.id?.value ?? (where?.id ? [where.id] : []);
        for (const id of ids) {
          const existing = rows.get(id);
          if (existing) Object.assign(existing, patch);
        }
        return { affected: ids.length };
      }),
      manager: {
        transaction: jest.fn(runWithRowLocks),
        getRepository: jest.fn((entity: any) => {
          if (entity?.name === 'Supplier' || entity === 'Supplier') {
            return { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'NCC Demo', is_active: true }) };
          }
          return {};
        }),
      },
    };

    const service = new PurchasingService(
      poRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { isSupplierActive: jest.fn().mockResolvedValue(true) } as any,
      {} as any,
      { getValue: jest.fn().mockResolvedValue(null) } as any,
    );

    jest.spyOn(service as any, 'assertPoCatalogActive').mockResolvedValue(undefined);

    return { service, rows, lockOrderLog, poRepo };
  }

  it('rejects the second concurrent createPooledPO on the same child PO with 409 mentioning PO code', async () => {
    const { service, rows } = createTransactionalHarness();

    const [first, second] = await Promise.allSettled([
      service.createPooledPO({ supplier_id: 1, child_po_ids: [20, 10] }),
      service.createPooledPO({ supplier_id: 1, child_po_ids: [10, 20] }),
    ]);

    const fulfilled = [first, second].filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    const rejected = [first, second].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect(rejected[0].reason.message).toContain('PO-NPL-10');
    expect(rejected[0].reason.message).toMatch(/đã được gộp/i);

    const pooledPos = Array.from(rows.values()).filter((r) => r.type === POType.POOLED);
    expect(pooledPos).toHaveLength(1);
    expect(rows.get(10).parent_po_id).toBe(pooledPos[0].id);
    expect(rows.get(20).parent_po_id).toBe(pooledPos[0].id);
  });

  it('locks source POs in ascending id order inside transaction and keeps single-user pooling intact', async () => {
    const { service, rows, lockOrderLog, poRepo } = createTransactionalHarness();

    const pooled = await service.createPooledPO({ supplier_id: 1, child_po_ids: [30, 10, 20, 10] });

    expect(poRepo.manager.transaction).toHaveBeenCalledTimes(1);
    expect(lockOrderLog).toEqual([10, 20, 30]);
    expect(pooled.type).toBe(POType.POOLED);
    expect(pooled.total_amount).toBe(400000);
    expect(rows.get(10).parent_po_id).toBe(pooled.id);
    expect(rows.get(20).parent_po_id).toBe(pooled.id);
    expect(rows.get(30).parent_po_id).toBe(pooled.id);
  });

  it('rejects pooling when a source PO is not DRAFT or does not exist', async () => {
    const { service, rows } = createTransactionalHarness();
    rows.get(10).status = POStatus.CANCELLED;

    await expect(
      service.createPooledPO({ supplier_id: 1, child_po_ids: [10] }),
    ).rejects.toThrow(ConflictException);

    await expect(
      service.createPooledPO({ supplier_id: 1, child_po_ids: [999] }),
    ).rejects.toThrow(NotFoundException);
  });
});
