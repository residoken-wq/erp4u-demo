import { Between, Not } from 'typeorm';
import { countImportErrorRows, UploadService } from './upload.service';

describe('Sales order Excel analysis', () => {
    function setup() {
        const find = jest.fn().mockResolvedValue([]);
        const readExcelSheet = jest.fn();
        const service: UploadService = Object.assign(Object.create(UploadService.prototype), {
            salesService: { orderRepo: { find } },
            customerRepo: { findOne: jest.fn().mockResolvedValue({ id: 7, name: 'Khách hàng Test 01' }) },
            productsService: { findOneBySku: jest.fn().mockResolvedValue({ is_active: true }) },
            readExcelSheet,
            // Không giới hạn phạm vi người phụ trách (actor quản trị).
            ownerScope: { predicate: jest.fn().mockResolvedValue(null) },
        });
        return { service, find, readExcelSheet };
    }

    it('counts overlapping row and order errors once, retaining errors without a row', () => {
        expect(countImportErrorRows([])).toBe(0);
        expect(countImportErrorRows([
            { row: 2, error: 'SKU' }, { rows: [2, 3, 3], error: 'Order' },
            { rows: [], error: 'Sheet' }, { error: 'File' },
        ])).toBe(4);
    });

    it('recognizes both Excel epochs and rejects impossible dates', () => {
        const { service } = setup();
        const epoch = new Date('1970-01-01T00:00:00Z');
        expect(service['tryParseImportDate'](25569)).toEqual(epoch);
        expect(service['tryParseImportDate'](24107, true)).toEqual(epoch);
        for (const value of [0, Infinity, '29/02/2025', '2026-04-31']) {
            expect(service['tryParseImportDate'](value)).toBeNull();
        }
    });

    it.each([
        ['2026-02-28T16:59:59.999Z', '2026-02-27T17:00:00Z', '2026-02-28T16:59:59.999Z'],
        ['2026-02-28T17:00:00.000Z', '2026-02-28T17:00:00Z', '2026-03-01T16:59:59.999Z'],
    ])('checks duplicates in the VN business day containing %s', async (instant, start, end) => {
        const { service, find } = setup();
        find.mockResolvedValueOnce([{ order_code: 'SO-TEST-01' }, { order_code: null }]);
        const codes = await service['findExistingImportDuplicates'](7, new Date(instant), 120, {});
        expect(codes).toEqual(['SO-TEST-01']);
        expect(find).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                customer: { id: 7 }, total_amount: 120, status: Not('CANCELLED'),
                order_date: Between(new Date(start), new Date(end)),
            },
        }));
    });

    it('rejects the entire faulty group while keeping a separate order for the same customer', async () => {
        const { service, readExcelSheet, find } = setup();
        const values = { customercode: 'TEST01', orderdate: '2026-03-01', sku: 'TEST01', quantity: 2, price: 60 };
        readExcelSheet.mockResolvedValue({ date1904: false, rows: [
            { row: 2, values },
            { row: 3, values: { ...values, quantity: -1 } },
            { row: 4, values: { ...values, ordernote: 'Test 02' } },
        ] });
        find.mockRejectedValueOnce(new Error('Test lookup unavailable'));
        const result = await service['analyzeSalesOrderImport'](Buffer.alloc(0), null);
        expect(countImportErrorRows(result.errors)).toBe(2);
        expect(result.errors).toEqual(expect.arrayContaining([
            expect.objectContaining({ row: 3 }), expect.objectContaining({ rows: [2] }),
        ]));
        expect(find).toHaveBeenCalledTimes(1);
        expect(result.orders).toEqual([expect.objectContaining({
            rows: [4], estimated_total: 120, order_date: '2026-03-01', existing_order_codes: [],
        })]);
        // Ngày thuần truyền sang createOrder để lưu 00:00 giờ VN, không phải Date 00:00 UTC.
        expect((result.orders[0] as any).payload.order_date).toBe('2026-03-01');
    });

    it('groups orders by Vietnam business date, not UTC date, when Excel dates carry a time', async () => {
        const { service, readExcelSheet } = setup();
        const values = { customercode: 'TEST01', sku: 'TEST01', quantity: 1, price: 50 };
        readExcelSheet.mockResolvedValue({ date1904: false, rows: [
            // 23:30 ngày 28/02 và 00:30 ngày 01/03 giờ VN: cùng ngày UTC 28/02 nhưng khác ngày nghiệp vụ.
            { row: 2, values: { ...values, orderdate: new Date('2026-02-28T16:30:00Z') } },
            { row: 3, values: { ...values, orderdate: new Date('2026-02-28T17:30:00Z') } },
        ] });
        const result = await service['analyzeSalesOrderImport'](Buffer.alloc(0), null);
        expect(result.errors).toEqual([]);
        expect(result.orders.map((o: any) => [o.rows, o.order_date])).toEqual([
            [[2], '2026-02-28'],
            [[3], '2026-03-01'],
        ]);
    });
});
