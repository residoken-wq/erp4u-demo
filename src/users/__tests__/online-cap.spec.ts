import { UsersController } from '../users.controller';
import { UsersService } from '../users.service';

describe('UsersService.getOnlineUsers cap', () => {
  it.each([200, 201])('signals truncation only above 200 rows (%i)', async (count) => {
    const rows = Array.from({ length: count }, (_, id) => ({ id }));
    const res = { setHeader: jest.fn() } as any;
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(), take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    };
    const service = Object.assign(Object.create(UsersService.prototype), {
      userRepo: { createQueryBuilder: () => qb },
    });
    const controller = new UsersController(service);
    const result = await controller.getOnline({}, res);
    expect(qb.take).toHaveBeenCalledWith(201);
    expect(result).toHaveLength(200);
    expect(result[199].id).toBe(199);
    if (count > 200) expect(res.setHeader).toHaveBeenCalledWith('X-Truncated', '1');
    else expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('limits the result to 200 newest active users', async () => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const service: any = Object.assign(Object.create(UsersService.prototype), {
      userRepo: { createQueryBuilder: jest.fn(() => qb) },
    });
    await service.getOnlineUsers();
    expect(qb.orderBy).toHaveBeenCalledWith('user.last_activity_at', 'DESC');
    expect(qb.take).toHaveBeenCalledWith(201);
  });
});
