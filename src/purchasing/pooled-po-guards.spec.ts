import { PurchasingService } from './purchasing.service';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { POStatus, PurchaseOrder } from './entities/purchase-order.entity';
import { GoodsReceipt } from '../inventory/entities/goods-receipt.entity';

function fixture() {
    const a = { id: 1, parent_po_id: 3, supplier_id: 7, status: 'PARTIAL_DELIVERED', type: 'MATERIAL',
        items: [{ id: 11, quantity: 10, unit_price: 10 }], vat_rate: 10, total_amount: 115 };
    const b = { ...a, id: 2, items: [{ id: 22, quantity: 1, unit_price: 100 }], vat_rate: 0, total_amount: 105 };
    const parent = { id: 3, supplier_id: 7, type: 'POOLED', items: [], child_pos: [a, b], total_amount: 220 };
    const rows = [a, b, parent];
    const builder = {
        update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
        returning: jest.fn().mockReturnThis(), execute: async () => ({ affected: 1, raw: [{ portal_issued_at: new Date() }] }),
    };
    const orders: any = {
        createQueryBuilder: () => builder,
        findOne: async ({ where }) => rows.find(row => row.id === where.id),
        create: data => ({ ...data, id: 4 }), save: async data => data,
        delete: jest.fn(), update: jest.fn(),
    };
    const receipts = {
        find: jest.fn(async ({ where }: any) => where.po_id.value.includes(3)
            ? [{ po_id: 3, status: 'COMPLETED', items: [{ po_item_id: 11, quantity: 4 }] }] : []),
        count: jest.fn().mockResolvedValue(0),
    };
    const other = { find: async () => [], count: jest.fn().mockResolvedValue(0), findOne: async () => null };
    const manager = { getRepository: entity => entity === PurchaseOrder ? orders : entity === GoodsReceipt ? receipts : other,
        transaction: fn => fn(manager) };
    orders.manager = manager;
    const returns = Object.assign(Object.create(PurchaseReturnsService.prototype), {
        loadPoTransactions: async () => [], loadDebtAllocationsByPo: async () => new Map(),
    });
    const service: PurchasingService = Object.assign(Object.create(PurchasingService.prototype), {
        poRepo: orders, purchaseReturnsService: returns, assertPoCatalogActive: async () => undefined,
    });
    return { service, orders, builder, receipts, other, a, b, parent, manager };
}

it('báo 4/10 đã nhập qua cha khi yêu cầu huỷ và bỏ qua dòng của con khác', async () => {
    const { service, manager } = fixture();
    expect(await service.getPurchaseReversalBalance(1, manager as any)).toMatchObject({
        total_received_quantity: 4, can_cancel_after_reversal: false,
    });
    expect((await service.getPurchaseReversalBalance(2, manager as any)).can_cancel_after_reversal).toBe(true);
});

it('không huỷ hoặc xoá con còn hàng đã nhập qua cha', async () => {
    const { service } = fixture();
    await expect(service.transitionPO(1, POStatus.CANCELLED)).rejects.toThrow(/4 đơn vị/);
    await expect(service.remove(1)).rejects.toThrow(/4 đơn vị/);
});

it('nháp cha chỉ chặn đúng con có dòng trên phiếu', async () => {
    const { service, receipts } = fixture();
    receipts.find.mockImplementation(async ({ where }) => where.po_id.value.includes(3)
        ? [{ po_id: 3, status: 'DRAFT', items: [{ po_item_id: 22, quantity: 1 }] }] : []);
    await expect(service.remove(2)).rejects.toThrow(/phiếu nhập kho nháp/);
    await expect(service.remove(1)).resolves.toBeUndefined();
});

it('từ chối gộp khác NCC, gán NCC đã chọn cho con còn trống', async () => {
    const { service, a, b, orders, builder } = fixture();
    for (const row of [a, b]) Object.assign(row, { parent_po_id: null, status: 'DRAFT' });
    const dto = { supplier_id: 7, child_po_ids: [1, 2] };
    b.supplier_id = 8;
    await expect(service.createPooledPO(dto)).rejects.toMatchObject({ status: 400 });
    Object.assign(b, { supplier_id: null });
    await service.createPooledPO(dto);
    expect(builder.where.mock.calls).toEqual([[{ id: 2 }]]);
    expect(orders.update).toHaveBeenCalledWith(expect.anything(), { parent_po_id: 4, supplier_id: 7 });
});

it('chỉ đổi NCC từ cha và đồng bộ các con', async () => {
    const { service, orders, builder } = fixture();
    await service.updatePO(3, { supplier_id: 7 });
    expect(builder.set).not.toHaveBeenCalled();
    await expect(service.updatePO(1, { supplier_id: 8 })).rejects.toMatchObject({ status: 400 });
    await service.updatePO(3, { supplier_id: 8 });
    expect(builder.where.mock.calls.map(([row]) => row.id).sort()).toEqual([1, 2, 3]);
    expect(new Set(builder.set.mock.calls.map(([row]) => row.uuid)).size).toBe(3);
    expect(builder.set).toHaveBeenCalledWith({ uuid: expect.any(String), portal_issued_at: expect.any(Function) });
    expect(orders.update).toHaveBeenCalledWith({ parent_po_id: 3 }, { supplier_id: 8 });
});

it.each(['nhập', 'chi'])('chặn đổi NCC khi có phiếu %s trong nhóm', async kind => {
    const { service, receipts, other } = fixture();
    (kind === 'nhập' ? receipts : other).count.mockResolvedValue(1);
    await expect(service.updatePO(3, { supplier_id: 8 })).rejects.toMatchObject({ status: 400 });
});

it('chặn đổi NCC PO gộp khi PO con gia công đã xuất nguyên liệu', async () => {
    const { service, a, other, orders } = fixture();
    a.type = 'OUTSOURCING';
    other.find = async () => [{ items: [{ material_id: 5, quantity: 2 }] }] as any;
    await expect(service.updatePO(3, { supplier_id: 8 })).rejects.toThrow(/NPL đã được xuất/);
    expect(orders.update).not.toHaveBeenCalled();
});

it('tách phí và VAT theo mức, loại con huỷ, giữ tổng cha', async () => {
    const { service, parent, a } = fixture();
    parent.child_pos.push({ ...a, id: 4, status: 'CANCELLED' });
    jest.spyOn(service, 'getPoNetPayable').mockResolvedValue(0);
    expect(await service.getPODetail(3)).toMatchObject({
        items_subtotal: 200, vat_amount: 10, shipping_fee: 10, total_amount: 220,
        vat_breakdown: [{ rate: 0, amount: 0 }, { rate: 10, amount: 10 }],
    });
});
