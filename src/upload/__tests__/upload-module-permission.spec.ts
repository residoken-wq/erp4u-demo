import { BadRequestException, HttpStatus } from '@nestjs/common';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { UploadController, isDryRunFlag, parseUploadModules } from '../upload.controller';

function makeController(grants: string[]) {
    const permCache = {
        hasAny: jest.fn(async (_groupId: number, perms: { module: string; action: string }[]) =>
            perms.some((p) => grants.includes(`${p.module}:${p.action}`))),
    } as unknown as PermissionCacheService;
    const controller = new UploadController({} as any, {} as any, {} as any, permCache);
    const check = (user: unknown, module: unknown) => (controller as any).assertUploadPermission(user, module);
    return { check, permCache };
}

const user = { id: 1, groupId: 3 };

describe('upload module permission', () => {
    it('parses single and comma separated modules', () => {
        expect(parseUploadModules('FINANCE')).toEqual(['FINANCE']);
        expect(parseUploadModules('INVENTORY, PURCHASE')).toEqual(['INVENTORY', 'PURCHASE']);
        expect(() => parseUploadModules('')).toThrow(BadRequestException);
        expect(() => parseUploadModules('USERS')).toThrow(BadRequestException);
        expect(() => parseUploadModules('DISCUSSION,SALES')).toThrow(BadRequestException);
    });

    it('accepts create or update on any listed module', async () => {
        const { check } = makeController(['INVENTORY:update']);
        await expect(check(user, 'INVENTORY,PURCHASE')).resolves.toBeUndefined();
        await expect(check(user, 'PURCHASE')).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('accepts PRODUCT:update for design files', async () => {
        const { check } = makeController(['PRODUCT:update']);
        await expect(check(user, 'PRODUCT,PRODUCTION')).resolves.toBeUndefined();
    });

    it('accepts FINANCE:create for payment attachments', async () => {
        const { check } = makeController(['FINANCE:create']);
        await expect(check(user, 'FINANCE')).resolves.toBeUndefined();
    });

    it('requires only a signed-in user for DISCUSSION', async () => {
        const { check, permCache } = makeController([]);
        await expect(check(user, 'DISCUSSION')).resolves.toBeUndefined();
        expect(permCache.hasAny).not.toHaveBeenCalled();
        await expect(check(undefined, 'DISCUSSION')).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('rejects view-only access', async () => {
        const { check } = makeController(['SALES:view']);
        await expect(check(user, 'SALES')).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });
});

describe('POST /upload/sales ?dryRun (P16)', () => {
    const file = { buffer: Buffer.from('PK') } as any;

    const user = { id: 11, groupId: 2 };
    function makeSalesController() {
        const uploadService = {
            previewSalesOrders: jest.fn().mockResolvedValue({ dryRun: true }),
            importSalesOrders: jest.fn().mockResolvedValue({ count: 0 }),
        };
        const controller = new UploadController(uploadService as any, {} as any, {} as any, {} as any);
        return { controller, uploadService };
    }

    it('isDryRunFlag fail-safe: có mặt và không phải 0/false/no/off ⇒ xem trước', () => {
        expect(['1', 'true', 'TRUE', 'yes', ['1'], 'on', 'y', 'enable', '', ' '].map(isDryRunFlag)).toEqual(Array(10).fill(true));
        expect(['0', 'false', ' FALSE ', 'no', 'off', 'Off', ['0']].map(isDryRunFlag)).toEqual(Array(7).fill(false));
        expect([undefined, null].map(isDryRunFlag)).toEqual([false, false]);
    });

    it('dryRun=1 gọi xem trước, không gọi nhập thật', async () => {
        const { controller, uploadService } = makeSalesController();
        await controller.uploadSales(file, '1', { user });
        expect(uploadService.previewSalesOrders).toHaveBeenCalledWith(file.buffer, user);
        expect(uploadService.importSalesOrders).not.toHaveBeenCalled();
    });

    it('không có dryRun giữ hành vi nhập thật', async () => {
        const { controller, uploadService } = makeSalesController();
        await controller.uploadSales(file, undefined, { user });
        expect(uploadService.importSalesOrders).toHaveBeenCalledWith(file.buffer, user);
        expect(uploadService.previewSalesOrders).not.toHaveBeenCalled();
    });
});
