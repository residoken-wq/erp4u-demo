import { HttpStatus } from '@nestjs/common';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { getConfigReadPerms, SystemController } from '../system.controller';

type Grant = string; // 'MODULE:action'

function makeController(grants: Grant[]) {
    const getValue = jest.fn().mockResolvedValue('demo-value');
    const permCache = {
        hasAny: jest.fn(async (_groupId: number, perms: { module: string; action: string }[]) =>
            perms.some((p) => grants.includes(`${p.module}:${p.action}`))),
    } as unknown as PermissionCacheService;
    const controller = new SystemController({ getValue } as any, permCache);
    return { controller, getValue };
}

const req = { user: { id: 1, groupId: 7 } };

describe('GET /system/config/:key read permissions', () => {
    it('allows HR:view or SYSTEM:view to read the candidate email flag', () => {
        expect(getConfigReadPerms('HR_CANDIDATE_EMAIL_ENABLED')).toEqual([
            { module: 'HR', action: 'view' },
            { module: 'SYSTEM', action: 'view' },
        ]);
    });

    it.each([
        'QUOTE_TERMS_LIST', 'QUOTE_DEFAULT_TERMS', 'QUOTE_DEFAULT_NOTE',
        'ORDER_TERMS_LIST', 'ORDER_DEFAULT_TERMS', 'ORDER_DEFAULT_NOTE',
        'DELIVERY_NOTICE_TEMPLATES', 'SALES_SHARED_DRIVE_LINK',
    ])('allows SALES:view to read %s', async (key) => {
        const { controller } = makeController(['SALES:view']);
        await expect(controller.getConfig(key, req)).resolves.toEqual({ key, value: 'demo-value' });
    });

    it('allows PRODUCT:view to read the shared drive link only', async () => {
        const { controller } = makeController(['PRODUCT:view']);
        await expect(controller.getConfig('SALES_SHARED_DRIVE_LINK', req)).resolves.toMatchObject({ key: 'SALES_SHARED_DRIVE_LINK' });
        await expect(controller.getConfig('ORDER_DEFAULT_TERMS', req)).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('requires SYSTEM:view for other keys', async () => {
        expect(getConfigReadPerms('RBAC_MODE')).toEqual([{ module: 'SYSTEM', action: 'view' }]);
        const sales = makeController(['SALES:view']);
        await expect(sales.controller.getConfig('RBAC_MODE', req)).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
        expect(sales.getValue).not.toHaveBeenCalled();

        const admin = makeController(['SYSTEM:view']);
        await expect(admin.controller.getConfig('RBAC_MODE', req)).resolves.toMatchObject({ key: 'RBAC_MODE' });
        await expect(admin.controller.getConfig('ORDER_DEFAULT_TERMS', req)).resolves.toMatchObject({ key: 'ORDER_DEFAULT_TERMS' });
    });

    it('keeps POS flags readable for any signed-in user', async () => {
        const { controller } = makeController([]);
        await expect(controller.getConfig('POS_SHIFT_REQUIRED', req)).resolves.toMatchObject({ key: 'POS_SHIFT_REQUIRED' });
        await expect(controller.getConfig('ALLOW_NEGATIVE_STOCK_POS', req)).resolves.toMatchObject({ key: 'ALLOW_NEGATIVE_STOCK_POS' });
    });

    it('allows HR:view or SYSTEM:view to read leave carryover settings', async () => {
        expect(getConfigReadPerms('HR_LEAVE_CARRYOVER_ENABLED')).toEqual([
            { module: 'HR', action: 'view' },
            { module: 'SYSTEM', action: 'view' },
        ]);
        expect(getConfigReadPerms('HR_LEAVE_CARRYOVER_MAX_DAYS')).toEqual([
            { module: 'HR', action: 'view' },
            { module: 'SYSTEM', action: 'view' },
        ]);
        const hr = makeController(['HR:view']);
        await expect(hr.controller.getConfig('HR_LEAVE_CARRYOVER_ENABLED', req)).resolves.toMatchObject({ key: 'HR_LEAVE_CARRYOVER_ENABLED' });
    });

    it('allows FINANCE:view or SYSTEM:view to read PAYMENT_VOUCHER_CIRCULAR and rejects others', async () => {
        expect(getConfigReadPerms('PAYMENT_VOUCHER_CIRCULAR')).toEqual([
            { module: 'FINANCE', action: 'view' },
            { module: 'SYSTEM', action: 'view' },
        ]);
        const finance = makeController(['FINANCE:view']);
        await expect(finance.controller.getConfig('PAYMENT_VOUCHER_CIRCULAR', req)).resolves.toEqual({
            key: 'PAYMENT_VOUCHER_CIRCULAR',
            value: 'demo-value',
        });

        const sales = makeController(['SALES:view']);
        await expect(sales.controller.getConfig('PAYMENT_VOUCHER_CIRCULAR', req)).rejects.toMatchObject({
            status: HttpStatus.FORBIDDEN,
        });
    });

    it('still hides secret keys', async () => {
        const { controller, getValue } = makeController(['SYSTEM:view', 'SALES:view']);
        await expect(controller.getConfig('DEMO_API_KEY', req)).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        expect(getValue).not.toHaveBeenCalled();
    });
});
