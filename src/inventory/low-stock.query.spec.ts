import { countLowStockItems, listLowStockItems } from './low-stock.query';

describe('low-stock.query', () => {
  it('đếm dùng đúng kho loại trừ và mẫu tìm kiếm đã escape', async () => {
    const query = jest.fn().mockResolvedValue([{ total: 3 }]);
    expect(await countLowStockItems({ query } as any, '50%_a')).toBe(3);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('IS DISTINCT FROM \'COMBO\'');
    expect(params[0]).toEqual(['KHO_LOI', 'KHO_THANH_LY', 'KHO_MAU']);
    expect(params[1]).toBe('%50\\%\\_a%');
  });

  it('liệt kê: total 0 thì không truy vấn trang; ngược lại map số và sắp theo thiếu nhiều', async () => {
    const empty = jest.fn().mockResolvedValue([{ total: 0 }]);
    expect(await listLowStockItems({ query: empty } as any, { page: 1, limit: 20 })).toEqual({ items: [], total: 0 });
    expect(empty).toHaveBeenCalledTimes(1);

    const query = jest.fn()
      .mockResolvedValueOnce([{ total: 1 }])
      .mockResolvedValueOnce([{ item_type: 'MATERIAL', item_id: '4', code: 'NPL01', name: 'Vải Demo', unit: null, stock: '2.50', min_stock: '5.00', shortage: '2.50' }]);
    const res = await listLowStockItems({ query } as any, { page: 3, limit: 10 });
    expect(res.total).toBe(1);
    expect(res.items[0]).toEqual({ item_type: 'MATERIAL', item_id: 4, code: 'NPL01', name: 'Vải Demo', unit: null, stock: 2.5, min_stock: 5, shortage: 2.5 });
    const [sql, params] = query.mock.calls[1];
    expect(sql).toContain('ORDER BY shortage DESC, item_type ASC, item_id ASC');
    expect(params.slice(2)).toEqual([10, 20]);
  });
});
