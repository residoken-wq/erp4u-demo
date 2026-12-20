import { SalesService } from './sales.service';

describe('createRevisionCore created_by', () => {
    const build = () => {
        const created: any[] = [];
        const order: any = { id: 1, version: 1, items: [] };
        const svc: any = Object.create(SalesService.prototype);
        svc.orderRepo = { findOne: async () => order, save: async (o: any) => o };
        svc.versionRepo = { create: (v: any) => { created.push(v); return v; }, save: async (v: any) => v };
        return { svc, created };
    };
    it('dùng username khi có', async () => {
        const { svc, created } = build();
        await svc.createRevisionCore(1, undefined, 'admin', 5);
        expect(created[0].created_by).toBe('admin');
    });
    it('không ghi chuỗi "undefined" khi thiếu người dùng', async () => {
        const { svc, created } = build();
        await svc.createRevision(1).catch(() => undefined);
        expect(created[0].created_by).not.toBe('undefined');
        expect(created[0].created_by).toBeNull();
    });
});
