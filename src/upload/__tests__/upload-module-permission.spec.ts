import { BadRequestException, HttpStatus } from '@nestjs/common';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { UploadController, parseUploadModules } from '../upload.controller';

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
