import { ProductsService } from '../products.service';

describe('ProductsService min_stock', () => {
  const service: any = Object.create(ProductsService.prototype);

  it('cleanData giữ min_stock đã chuẩn hoá, rỗng thành null, không gửi thì bỏ qua', () => {
    expect(service.cleanData({ sku: 'SP-DEMO-1', min_stock: '' }).min_stock).toBeNull();
    expect(service.cleanData({ sku: 'SP-DEMO-1', min_stock: '0' }).min_stock).toBe(0);
    expect(service.cleanData({ sku: 'SP-DEMO-1', min_stock: 2.5 }).min_stock).toBe(2.5);
    expect('min_stock' in service.cleanData({ sku: 'SP-DEMO-1' })).toBe(false);
  });

  it('cleanData từ chối giá trị âm hoặc không phải số', () => {
    expect(() => service.cleanData({ min_stock: -1 })).toThrow('Mức tồn tối thiểu');
    expect(() => service.cleanData({ min_stock: 'abc' })).toThrow('Mức tồn tối thiểu');
  });

  it('danh sách đầy đủ có chọn min_stock', () => {
    expect((ProductsService as any).FULL_PRODUCT_SELECT).toContain('min_stock');
  });
});
