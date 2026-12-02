import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { SalesController } from '../sales.controller';

describe('Sales checklist write permissions', () => {
    it.each([
        'initChecklist',
        'toggleChecklistItem',
        'addChecklistItem',
        'syncChecklist',
    ] as const)('%s requires SALES:update in both permission systems', async (method) => {
        const handler = SalesController.prototype[method];
        const reflector = new Reflector();
        const findOne = jest.fn().mockResolvedValue({ can_view: true, can_update: false });
        const guard = new PermissionsGuard(reflector, { findOne } as any, {} as any);
        const context = new ExecutionContextHost([{ user: { groupId: 6 } }], SalesController, handler);

        expect(reflector.get(RBAC_KEY, handler)).toEqual({
            tier: 'PERM',
            any: [{ module: 'SALES', action: 'update' }],
        });
        await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 403 });
        expect(findOne).toHaveBeenCalledWith({ where: { group_id: 6, module_code: 'SALES' } });

        findOne.mockResolvedValue({ can_view: false, can_update: true });
        await expect(guard.canActivate(context)).resolves.toBe(true);
    });
});
