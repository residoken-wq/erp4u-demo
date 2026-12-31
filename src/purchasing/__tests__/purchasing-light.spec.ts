import { PurchasingService } from '../purchasing.service';
import { PurchasingController } from '../purchasing.controller';

function fixture(rows: unknown[]) {
    const find = jest.fn().mockResolvedValue(rows);
    const service = Object.assign(Object.create(PurchasingService.prototype), { poRepo: { find } });
    return { find, service, controller: new PurchasingController(service) };
}

test('QC keeps zero, decimal and repeated quantities without shipping item rows', async () => {
    const { find, controller } = fixture([
        { id: 8, supplier_id: 4, items: [{ quantity: '2.5' }, { quantity: 2.5 }, { quantity: null }] },
        { id: 3, items: [] },
    ]);
    expect(await controller.findAll('1', undefined, '4', undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'qc')).toEqual([
        { id: 8, supplier_id: 4, total_quantity: 5 }, { id: 3, total_quantity: 0 },
    ]);
    expect(find.mock.calls[0][0]).toMatchObject({
        where: { supplier_id: 4 }, order: { created_at: 'DESC' }, relations: ['supplier', 'items'],
        select: { items: { id: true, quantity: true }, supplier: { name: true }, created_at: true },
    });
});

test('design list selects only card fields and design presence, preserving order', async () => {
    const { find, service } = fixture([]);
    await service.getAllPOs({ lite: true, projection: 'design', status: ['SENT'] });
    const options = find.mock.calls[0][0];
    expect(options.where.type).toBe('OUTSOURCING');
    expect(options.where.status.value).toEqual(['SENT']);
    expect(options.order).toEqual({ created_at: 'DESC' });
    expect(options.select.items).toEqual({
        id: true, description: true, quantity: true, product_id: true,
        product: { id: true, name: true, sku: true, category: true },
        material: { id: true, name: true, code: true }, print_design: { id: true },
    });
    expect(options.select.pfo.sales_order.customer.name).toBe(true);
});

test('production dashboard keeps every order and loads no relations', async () => {
    const rows = [{ id: 2, type: 'POOLED' }, { id: 1, type: 'MATERIAL' }];
    const { find, controller } = fixture(rows);
    expect(await controller.findAll('1', undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'dashboard')).toEqual(rows);
    const options = find.mock.calls[0][0];
    expect(options.relations).toBeUndefined();
    expect(options.where).toEqual({});
    expect(Object.keys(options.select)).toEqual(expect.arrayContaining(
        ['id', 'po_code', 'type', 'status', 'total_amount', 'paid_amount', 'expected_delivery_date']));
});
