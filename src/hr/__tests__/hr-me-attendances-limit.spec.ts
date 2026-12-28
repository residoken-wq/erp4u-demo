import { HrMeController } from '../hr-me.controller';
import { HrService } from '../hr.service';

describe('GET /hr/me/attendances limit', () => {
  const employee = { id: 7, full_name: 'Nhân viên Demo 01' };
  const req = { user: { id: 1 } };
  let hr: any;
  let ctrl: HrMeController;

  beforeEach(() => {
    hr = {
      findEmployeeByUserId: jest.fn().mockResolvedValue(employee),
      findAttendances: jest.fn().mockResolvedValue([]),
    };
    ctrl = new HrMeController(hr);
  });

  it('limit hợp lệ → truyền xuống, luôn lọc theo chính mình', async () => {
    await ctrl.getMyAttendances(req, undefined, undefined, '40');
    expect(hr.findAttendances).toHaveBeenCalledWith(7, undefined, undefined, 40);
  });

  it.each([undefined, '0', '101', '-1', 'abc', '2.5', ''])('limit=%p → không giới hạn', async (v) => {
    await ctrl.getMyAttendances(req, undefined, undefined, v as any);
    expect(hr.findAttendances).toHaveBeenCalledWith(7, undefined, undefined, undefined);
  });

  it('month/year không limit giữ hành vi cũ', async () => {
    await ctrl.getMyAttendances(req, '3', '2026');
    expect(hr.findAttendances).toHaveBeenCalledWith(7, 3, 2026, undefined);
  });

  it('service: take đúng và giữ order; thiếu limit → không take', async () => {
    const repo = { find: jest.fn().mockResolvedValue([]) };
    const svc: any = Object.create(HrService.prototype);
    svc.attendanceRepo = repo;
    await svc.findAttendances(7, undefined, undefined, 40);
    expect(repo.find).toHaveBeenLastCalledWith({
      where: { employee_id: 7 },
      relations: ['employee'],
      order: { date: 'DESC', check_in: 'DESC' },
      take: 40,
    });
    await svc.findAttendances(7);
    expect(repo.find.mock.calls[1][0]).not.toHaveProperty('take');
    expect(repo.find.mock.calls[1][0].order).toEqual({ date: 'DESC', check_in: 'DESC' });
  });
});
