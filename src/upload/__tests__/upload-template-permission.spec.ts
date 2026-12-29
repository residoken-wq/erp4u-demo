import { BadRequestException, HttpStatus } from '@nestjs/common';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { TEMPLATE_PERMISSIONS, UploadController } from '../upload.controller';

// Mọi loại mẫu mà UploadService.getTemplate dựng được phải có quyền tải tương ứng,
// nếu không nút "Tải File Mẫu" trả 400 "Unknown template" (lỗi mẫu công nợ đầu kỳ KH).
const SERVICE_TEMPLATE_TYPES = [
  'materials', 'products', 'boms', 'combos', 'customers', 'suppliers', 'sales', 'customer-opening-balances',
];

function makeController(grants: string[]) {
  const permCache = {
    hasAny: jest.fn(async (_groupId: number, perms: { module: string; action: string }[]) =>
      perms.some((p) => grants.includes(`${p.module}:${p.action}`))),
    canViewCostPrice: jest.fn(async () => false),
    canViewPurchaseCost: jest.fn(async () => false),
  } as unknown as PermissionCacheService;
  const uploadService = { getTemplate: jest.fn(async () => Buffer.from('xlsx')) };
  const controller = new UploadController(uploadService as any, {} as any, {} as any, permCache);
  const res = { set: jest.fn(), end: jest.fn() };
  const download = (type: string) => controller.downloadTemplate(type, res as any, { user: { id: 1, groupId: 3 } });
  return { download, uploadService, res };
}

describe('upload template permission', () => {
  it('maps every template type the service can build', () => {
    expect([...TEMPLATE_PERMISSIONS.keys()].sort()).toEqual([...SERVICE_TEMPLATE_TYPES].sort());
  });

  it('lets FINANCE:create or FINANCE:update download the customer opening balance template', async () => {
    for (const grant of ['FINANCE:create', 'FINANCE:update']) {
      const { download, uploadService, res } = makeController([grant]);
      await download('customer-opening-balances');
      expect(uploadService.getTemplate).toHaveBeenCalledWith('customer-opening-balances', expect.any(Object));
      expect(res.end).toHaveBeenCalled();
    }
  });

  it('rejects the opening balance template without FINANCE write permission', async () => {
    const { download } = makeController(['FINANCE:view', 'SALES:create']);
    await expect(download('customer-opening-balances')).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
  });

  it('keeps create-only permission for other templates and rejects unknown types', async () => {
    await expect(makeController(['SALES:update']).download('customers')).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    await expect(makeController(['SALES:create']).download('customers')).resolves.toBeUndefined();
    await expect(makeController(['SALES:create']).download('unknown')).rejects.toThrow(BadRequestException);
  });
});
