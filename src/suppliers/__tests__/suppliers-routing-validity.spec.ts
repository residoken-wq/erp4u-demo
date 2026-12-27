import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SuppliersService } from '../suppliers.service';
import { routingPriceValidity, parseOptionalBusinessDate } from '../../common/routing-price-validity';

function build(opts: { hasProductUpdate?: boolean; routing?: any } = {}) {
  const routingRepo: any = {
    findOne: jest.fn().mockResolvedValue(opts.routing ?? null),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn(async (x: any) => x),
    create: jest.fn((x: any) => x),
  };
  const productRepo: any = { findOne: jest.fn().mockResolvedValue({ id: 12, sku: 'SP-012', name: 'Áo Demo' }) };
  const processRepo: any = { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'May vắt sổ' }) };
  const supplierRepo: any = { findOne: jest.fn().mockResolvedValue({ id: 12, name: 'Xưởng Demo 01' }) };
  const txManager: any = {
    getRepository: jest.fn((e: any) => {
      if (e === 'Process') return processRepo;
      if (e && e.name === 'Product') return productRepo;
      if (e && e.name === 'Supplier') return supplierRepo;
      return routingRepo;
    }),
  };
  routingRepo.manager = { transaction: jest.fn(async (cb: any) => cb(txManager)) };
  const permCache: any = { hasAny: jest.fn().mockResolvedValue(opts.hasProductUpdate ?? true) };
  const service = new SuppliersService({} as any, {} as any, routingRepo, {} as any, {} as any, undefined, productRepo, permCache);
  return { service, routingRepo, permCache };
}

describe('Giá công đoạn nhà gia công — thời hạn / sửa / xoá', () => {
  const base = { supplierId: 12, itemId: 1, itemType: 'PROCESS', productId: 12, price: 25000 };

  describe('addSupplierPrice lưu thời hạn', () => {
    it('lưu valid_from/valid_to vào dòng định tuyến hiện có', async () => {
      const h = build();
      h.routingRepo.find.mockResolvedValueOnce([{ id: 22, product_id: 12, process_id: 1, supplier_id: 12, cost: 1000 }]);
      const res = await h.service.addSupplierPrice({ ...base, validFrom: '2026-01-01', validTo: '2026-12-31' });
      expect(res).toMatchObject({ id: 22, cost: 25000, valid_from: '2026-01-01', valid_to: '2026-12-31' });
    });

    it('không có thời hạn => lưu null', async () => {
      const h = build();
      h.routingRepo.find.mockResolvedValueOnce([{ id: 22, product_id: 12, process_id: 1, supplier_id: 12, cost: 1000, valid_from: '2026-01-01' }]);
      const res: any = await h.service.addSupplierPrice({ ...base, validFrom: '', validTo: null });
      expect(res.valid_from).toBeNull();
      expect(res.valid_to).toBeNull();
    });

    it.each([
      ['định dạng ISO timestamp', { validFrom: '2026-01-01T00:00:00.000Z' }],
      ['ngày không có thật', { validFrom: '2026-02-30' }],
      ['dd/mm/yyyy', { validTo: '31/12/2026' }],
      ['valid_from > valid_to', { validFrom: '2026-12-31', validTo: '2026-01-01' }],
    ])('400 khi %s', async (_n, extra) => {
      const h = build();
      await expect(h.service.addSupplierPrice({ ...base, ...extra })).rejects.toThrow(BadRequestException);
      expect(h.routingRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('updateSupplierRouting', () => {
    it('sửa giá + thời hạn đúng dòng của xưởng', async () => {
      const h = build({ routing: { id: 5, supplier_id: 12, cost: 100 } });
      const res: any = await h.service.updateSupplierRouting(12, 5, { price: 30000, validFrom: '2026-03-01', validTo: '2026-06-30' });
      expect(res).toMatchObject({ id: 5, cost: 30000, valid_from: '2026-03-01', valid_to: '2026-06-30', supplier_id: 12 });
    });

    it('404 khi dòng thuộc xưởng khác', async () => {
      const h = build({ routing: { id: 5, supplier_id: 99, cost: 100 } });
      await expect(h.service.updateSupplierRouting(12, 5, { price: 1000 })).rejects.toThrow(NotFoundException);
      expect(h.routingRepo.save).not.toHaveBeenCalled();
    });

    it('404 khi dòng không tồn tại', async () => {
      const h = build();
      await expect(h.service.updateSupplierRouting(12, 5, { price: 1000 })).rejects.toThrow(NotFoundException);
    });

    it.each([
      ['giá 0', { price: 0 }],
      ['thiếu giá', {}],
      ['thời hạn sai', { price: 1000, validFrom: 'abc' }],
      ['từ > đến', { price: 1000, validFrom: '2026-05-02', validTo: '2026-05-01' }],
    ])('400 khi %s', async (_n, body) => {
      const h = build({ routing: { id: 5, supplier_id: 12, cost: 100 } });
      await expect(h.service.updateSupplierRouting(12, 5, body)).rejects.toThrow(BadRequestException);
      expect(h.routingRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('removeSupplierRouting', () => {
    const row = () => ({ id: 5, product_id: 12, process_id: 1, supplier_id: 12, cost: 100, valid_from: '2026-01-01', valid_to: null, step_name: 'May', product: { name: 'Áo Demo' } });

    it('gỡ xưởng, giữ dòng quy trình, xoá giá + thời hạn', async () => {
      const h = build({ routing: row() });
      const res = await h.service.removeSupplierRouting(12, 5, { id: 1, groupId: 1 });
      expect(res).toEqual({ success: true, id: 5 });
      expect(h.routingRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 5, supplier_id: null, cost: 0, valid_from: null, valid_to: null }),
      );
    });

    it('403 khi thiếu PRODUCT:update', async () => {
      const h = build({ routing: row(), hasProductUpdate: false });
      await expect(h.service.removeSupplierRouting(12, 5, { id: 2, groupId: 5 })).rejects.toThrow(ForbiddenException);
      expect(h.routingRepo.save).not.toHaveBeenCalled();
    });

    it('404 khi dòng thuộc xưởng khác', async () => {
      const h = build({ routing: { ...row(), supplier_id: 99 } });
      await expect(h.service.removeSupplierRouting(12, 5, { id: 1, groupId: 1 })).rejects.toThrow(NotFoundException);
    });
  });

  describe('routingPriceValidity (ngày nghiệp vụ VN)', () => {
    it('phân loại trạng thái', () => {
      expect(routingPriceValidity(null, null, '2026-06-01')).toBe('NO_LIMIT');
      expect(routingPriceValidity('2026-01-01', '2026-12-31', '2026-06-01')).toBe('ACTIVE');
      expect(routingPriceValidity('2026-01-01', '2026-05-31', '2026-06-01')).toBe('EXPIRED');
      expect(routingPriceValidity('2026-07-01', null, '2026-06-01')).toBe('NOT_STARTED');
      expect(routingPriceValidity(null, '2026-06-01', '2026-06-01')).toBe('ACTIVE');
      expect(routingPriceValidity('2026-06-01', null, '2026-06-01')).toBe('ACTIVE');
    });
    it('parseOptionalBusinessDate', () => {
      expect(parseOptionalBusinessDate('')).toBeNull();
      expect(parseOptionalBusinessDate('2026-02-28')).toBe('2026-02-28');
      expect(() => parseOptionalBusinessDate('2026-13-01')).toThrow(RangeError);
    });
  });
});
