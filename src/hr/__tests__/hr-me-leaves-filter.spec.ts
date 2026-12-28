import { HrMeController, toMyLeaveView } from '../hr-me.controller';
import { HrService } from '../hr.service';

describe('HR /hr/me/leaves SQL filter', () => {
    it('getMyLeaves truyền employee.id vào service và chỉ trả kết quả service', async () => {
        const mine = [{ id: 1, employee_id: 7 }];
        const service = {
            findEmployeeByUserId: jest.fn().mockResolvedValue({ id: 7, user_id: 3 }),
            findAllLeaves: jest.fn().mockResolvedValue(mine),
        } as unknown as HrService;
        const me = new HrMeController(service);
        const res = await me.getMyLeaves({ user: { userId: 3 } }, 'PENDING' as any);
        expect(service.findAllLeaves).toHaveBeenCalledWith('PENDING', 7);
        expect(res).toEqual(mine);
    });

    describe('findAllLeaves', () => {
        const build = () => {
            const find = jest.fn().mockResolvedValue([]);
            const service = Object.create(HrService.prototype) as any;
            service.leaveRepo = { find };
            return { service: service as HrService, find };
        };

        it('đặt where.employee_id và status khi có employeeId', async () => {
            const { service, find } = build();
            await service.findAllLeaves('APPROVED' as any, 7);
            expect(find.mock.calls[0][0].where).toEqual({ status: 'APPROVED', employee_id: 7 });
        });

        it('không có employeeId: where như cũ', async () => {
            const { service, find } = build();
            await service.findAllLeaves('APPROVED' as any);
            expect(find.mock.calls[0][0].where).toEqual({ status: 'APPROVED' });
            await service.findAllLeaves();
            expect(find.mock.calls[1][0].where).toEqual({});
        });
    });

    it('người duyệt chỉ còn id và họ tên, không lộ email/IP/thiết bị', async () => {
        const leave = {
            id: 2,
            employee_id: 7,
            approved_by: { id: 9, full_name: 'Duyệt Test 01', email: 'duyet01@example.com', ip_address: '203.0.113.5', device_info: 'x', last_activity_at: new Date() },
        };
        const service = {
            findEmployeeByUserId: jest.fn().mockResolvedValue({ id: 7, user_id: 3 }),
            findAllLeaves: jest.fn().mockResolvedValue([leave]),
            findOneLeave: jest.fn().mockResolvedValue(leave),
        } as unknown as HrService;
        const me = new HrMeController(service);
        const list = await me.getMyLeaves({ user: { userId: 3 } });
        expect(list[0].approved_by).toEqual({ id: 9, full_name: 'Duyệt Test 01' });
        const one = await me.getMyLeaveById({ user: { userId: 3 } }, '2');
        expect(one.approved_by).toEqual({ id: 9, full_name: 'Duyệt Test 01' });
        expect(toMyLeaveView({ id: 3, approved_by: null })).toEqual({ id: 3, approved_by: null });
    });
});
