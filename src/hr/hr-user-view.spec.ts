import { HrController } from './hr.controller';
import { toHrUserView, withSafeUser, withSafeUsers } from './hr-user-view';

const fullUser = {
    id: 7, full_name: 'Nhân viên Test 01', username: 'test01', email: 'test01@example.com',
    ip_address: '10.0.0.1', device_info: 'Demo', last_activity_at: new Date(),
};
const LEAK = ['email', 'ip_address', 'device_info', 'last_activity_at'];

describe('hr-user-view', () => {
    it('toHrUserView giữ id/full_name/username, null an toàn', () => {
        expect(toHrUserView(fullUser)).toEqual({ id: 7, full_name: 'Nhân viên Test 01', username: 'test01' });
        expect(toHrUserView(null)).toBeNull();
    });
    it('withSafeUser giữ trường khác, bỏ trường nhạy cảm', () => {
        const out: any = withSafeUser({ id: 1, note: 'x', user: fullUser }, 'user');
        expect(out.note).toBe('x');
        LEAK.forEach((k) => expect(out.user).not.toHaveProperty(k));
        expect(withSafeUser({ id: 1, user: null }, 'user').user).toBeNull();
    });
    it('withSafeUsers xử lý mảng', () => {
        const out: any[] = withSafeUsers([{ user: fullUser }, { user: null }], 'user');
        expect(out[0].user.username).toBe('test01');
        expect(out[1].user).toBeNull();
    });
});

describe('HrController áp helper', () => {
    const svc: any = {
        findAllEmployees: jest.fn().mockResolvedValue([{ id: 1, user: fullUser }]),
        findOneEmployee: jest.fn().mockResolvedValue({ id: 1, user: fullUser }),
        findEmployeeByUserId: jest.fn().mockResolvedValue({ id: 1, user: fullUser }),
        findAllLeaves: jest.fn().mockResolvedValue([{ id: 2, approved_by: fullUser }]),
    };
    const ctrl = Object.create(HrController.prototype);
    ctrl.hrService = svc;

    it('GET employees / employees/:id / by-user', async () => {
        const r: any[] = [(await ctrl.findAllEmployees())[0], await ctrl.findOneEmployee('1'), await ctrl.findEmployeeByUserId('7')];
        r.forEach((e) => { expect(e.user.username).toBe('test01'); LEAK.forEach((k) => expect(e.user).not.toHaveProperty(k)); });
    });
    it('GET leaves', async () => {
        const l = (await ctrl.findAllLeaves())[0];
        expect(l.approved_by.full_name).toBe('Nhân viên Test 01');
        LEAK.forEach((k) => expect(l.approved_by).not.toHaveProperty(k));
    });
});
