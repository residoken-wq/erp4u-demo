import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { SalesOwnerScopeGuard } from '../system/sales-owner-scope.guard';
import { InventoryController } from './inventory.controller';
import { InventoryService, SUPPLIER_TX_LIMIT } from './inventory.service';

describe('Supplier stocks transaction cap', () => {
  const makeRows = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      id: count - idx,
      created_at: new Date(2026, 0, 1, 0, 0, count - idx),
    }));

  const createService = (rows: any[], stocks = [{ id: 1, supplier_id: 7 }]) => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    };
    const supplierStockRepo = { find: jest.fn().mockResolvedValue(stocks) };
    const supplierTxRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      supplierStockRepo,
      supplierTxRepo,
    });
    return { service, qb, supplierStockRepo };
  };

  it('caps at 500 transactions and sets transactions_truncated=true when 501 rows exist', async () => {
    const rows = makeRows(SUPPLIER_TX_LIMIT + 1);
    const { service, qb } = createService(rows);

    const res = await service.getSupplierStocks(7);

    expect(qb.orderBy).toHaveBeenCalledWith('tx.created_at', 'DESC');
    expect(qb.addOrderBy).toHaveBeenCalledWith('tx.id', 'DESC');
    expect(qb.take).toHaveBeenCalledWith(SUPPLIER_TX_LIMIT + 1);
    expect(res.transactions).toHaveLength(SUPPLIER_TX_LIMIT);
    expect(res.transactions).toEqual(rows.slice(0, SUPPLIER_TX_LIMIT));
    expect(res.transactions_truncated).toBe(true);
    expect(res.transactions_limit).toBe(SUPPLIER_TX_LIMIT);
    expect(res.stocks).toEqual([{ id: 1, supplier_id: 7 }]);
  });

  it.each([0, 12, SUPPLIER_TX_LIMIT])(
    'sets transactions_truncated=false when %i rows are returned (<= 500)',
    async (count) => {
      const rows = makeRows(count);
      const { service, qb } = createService(rows);

      const res = await service.getSupplierStocks(7);

      expect(qb.take).toHaveBeenCalledWith(SUPPLIER_TX_LIMIT + 1);
      expect(res.transactions).toHaveLength(count);
      expect(res.transactions_truncated).toBe(false);
      expect(res.transactions_limit).toBe(SUPPLIER_TX_LIMIT);
    },
  );

  it('still applies the 500 transaction cap when date filters are provided', async () => {
    const rows = makeRows(SUPPLIER_TX_LIMIT + 1);
    const { service, qb } = createService(rows);

    const res = await service.getSupplierStocks(7, '2026-01-01', '2026-12-31');

    expect(qb.andWhere).toHaveBeenCalledWith('tx.created_at >= :startDate', { startDate: new Date('2025-12-31T17:00:00Z') });
    expect(qb.andWhere).toHaveBeenCalledWith('tx.created_at < :endDate', { endDate: new Date('2026-12-31T17:00:00Z') });
    expect(qb.take).toHaveBeenCalledWith(SUPPLIER_TX_LIMIT + 1);
    expect(res.transactions).toHaveLength(SUPPLIER_TX_LIMIT);
    expect(res.transactions_truncated).toBe(true);
    expect(res.transactions_limit).toBe(SUPPLIER_TX_LIMIT);
  });

  describe('InventoryController.getSupplierStocks ParseIntPipe', () => {
    let app: INestApplication;
    const getSupplierStocks = jest.fn();

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [InventoryController],
        providers: [{ provide: InventoryService, useValue: { getSupplierStocks } }],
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
      getSupplierStocks.mockReset();
    });

    afterAll(async () => {
      if (app) await app.close();
    });

    it('rejects non-numeric supplierId with 400 before calling service', async () => {
      await request(app.getHttpServer()).get('/inventory/supplier-stocks/abc').expect(400);
      expect(getSupplierStocks).not.toHaveBeenCalled();
    });

    it('passes numeric supplierId and optional dates to service', async () => {
      getSupplierStocks.mockResolvedValue({
        stocks: [],
        transactions: [],
        transactions_truncated: false,
        transactions_limit: SUPPLIER_TX_LIMIT,
      });

      await request(app.getHttpServer())
        .get('/inventory/supplier-stocks/15?startDate=2026-01-01&endDate=2026-12-31')
        .expect(200);

      expect(getSupplierStocks).toHaveBeenCalledWith(15, '2026-01-01', '2026-12-31');
    });
  });
});
