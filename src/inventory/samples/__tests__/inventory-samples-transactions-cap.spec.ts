import { BadRequestException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissionsGuard } from '../../../auth/permissions.guard';
import { RBAC_KEY } from '../../../auth/permissions.decorator';
import { SalesOwnerScopeGuard } from '../../../system/sales-owner-scope.guard';
import { InventorySamplesController } from '../inventory-samples.controller';
import { InventorySamplesService, SAMPLE_TX_LIMIT } from '../inventory-samples.service';

describe('InventorySamplesService.getTransactions cap & VN date filter', () => {
  const makeRows = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      id: count - idx,
      code: `XHM-${count - idx}`,
      created_at: new Date(2026, 11, 1, 0, 0, count - idx),
    }));

  const createService = (rows: any[]) => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    };
    const txRepo: any = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    };
    const service: InventorySamplesService = Object.assign(
      Object.create(InventorySamplesService.prototype),
      { txRepo },
    );
    return { service, qb, txRepo };
  };

  it('caps at 500 transactions ordered by (created_at, id) DESC and sets truncated=true when 501 rows exist', async () => {
    const rows = makeRows(SAMPLE_TX_LIMIT + 1);
    const { service, qb } = createService(rows);

    const res = await service.getTransactions();

    expect(qb.orderBy).toHaveBeenCalledWith('tx.created_at', 'DESC');
    expect(qb.addOrderBy).toHaveBeenCalledWith('tx.id', 'DESC');
    expect(qb.take).toHaveBeenCalledWith(SAMPLE_TX_LIMIT + 1);
    expect(res.items).toHaveLength(SAMPLE_TX_LIMIT);
    expect(res.items).toEqual(rows.slice(0, SAMPLE_TX_LIMIT));
    expect(res.truncated).toBe(true);
    expect(res.limit).toBe(SAMPLE_TX_LIMIT);
  });

  it.each([0, 12, SAMPLE_TX_LIMIT])(
    'sets truncated=false when %i rows are returned (<= 500)',
    async (count) => {
      const rows = makeRows(count);
      const { service, qb } = createService(rows);

      const res = await service.getTransactions();

      expect(qb.take).toHaveBeenCalledWith(SAMPLE_TX_LIMIT + 1);
      expect(res.items).toHaveLength(count);
      expect(res.truncated).toBe(false);
      expect(res.limit).toBe(SAMPLE_TX_LIMIT);
    },
  );

  it('applies Vietnam timezone day boundaries when from and to are provided', async () => {
    const rows = makeRows(SAMPLE_TX_LIMIT + 1);
    const { service, qb } = createService(rows);

    const res = await service.getTransactions({ from: '2026-12-01', to: '2026-12-31' });

    expect(qb.andWhere).toHaveBeenNthCalledWith(1, 'tx.created_at >= :fromStart', {
      fromStart: new Date('2026-11-30T17:00:00.000Z'),
    });
    expect(qb.andWhere).toHaveBeenNthCalledWith(2, 'tx.created_at <= :toEnd', {
      toEnd: new Date('2026-12-31T16:59:59.999Z'),
    });
    expect(res.items).toHaveLength(SAMPLE_TX_LIMIT);
    expect(res.truncated).toBe(true);
  });

  it('supports single-sided from or to filters', async () => {
    const { service: sFrom, qb: qbFrom } = createService([]);
    await sFrom.getTransactions({ from: '2026-12-15' });
    expect(qbFrom.andWhere).toHaveBeenCalledTimes(1);
    expect(qbFrom.andWhere).toHaveBeenCalledWith('tx.created_at >= :fromStart', {
      fromStart: new Date('2026-12-14T17:00:00.000Z'),
    });

    const { service: sTo, qb: qbTo } = createService([]);
    await sTo.getTransactions({ to: '2026-12-15' });
    expect(qbTo.andWhere).toHaveBeenCalledTimes(1);
    expect(qbTo.andWhere).toHaveBeenCalledWith('tx.created_at <= :toEnd', {
      toEnd: new Date('2026-12-15T16:59:59.999Z'),
    });
  });

  it('rejects invalid VN dates or inverted range with BadRequestException', async () => {
    const { service, txRepo } = createService([]);

    await expect(service.getTransactions({ from: '2026-02-30' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.getTransactions({ to: 'invalid-date' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.getTransactions({ from: '2026-12-20', to: '2026-12-10' }),
    ).rejects.toThrow(BadRequestException);
    expect(txRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  describe('InventorySamplesController.getTransactions & RBAC metadata', () => {
    let app: INestApplication;
    const realService = Object.assign(Object.create(InventorySamplesService.prototype), {
      txRepo: { createQueryBuilder: jest.fn() },
    });
    const getTransactionsSpy = jest.fn(async (opts?: { from?: string; to?: string }) => {
      if (opts) return realService.getTransactions(opts);
      return { items: [], truncated: false, limit: SAMPLE_TX_LIMIT };
    });

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [InventorySamplesController],
        providers: [
          {
            provide: InventorySamplesService,
            useValue: { getTransactions: getTransactionsSpy },
          },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(PermissionsGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(SalesOwnerScopeGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = moduleRef.createNestApplication();
      await app.init();
    });

    beforeEach(() => {
      getTransactionsSpy.mockClear();
    });

    afterAll(async () => {
      if (app) await app.close();
    });

    it('preserves @Perm(INVENTORY, view) on GET /inventory/samples/transactions', () => {
      const rbacMeta = Reflect.getMetadata(
        RBAC_KEY,
        InventorySamplesController.prototype.getTransactions,
      );
      expect(rbacMeta).toEqual({ tier: 'PERM', any: [{ module: 'INVENTORY', action: 'view' }] });
    });

    it('forwards from/to params and rejects invalid range with HTTP 400', async () => {
      await request(app.getHttpServer())
        .get('/inventory/samples/transactions')
        .expect(200);
      expect(getTransactionsSpy).toHaveBeenLastCalledWith();

      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      realService.txRepo.createQueryBuilder.mockReturnValue(qb);

      await request(app.getHttpServer())
        .get('/inventory/samples/transactions?from=2026-12-01&to=2026-12-31')
        .expect(200);
      expect(getTransactionsSpy).toHaveBeenLastCalledWith({
        from: '2026-12-01',
        to: '2026-12-31',
      });

      await request(app.getHttpServer())
        .get('/inventory/samples/transactions?from=2026-12-31&to=2026-12-01')
        .expect(400);
    });
  });
});
