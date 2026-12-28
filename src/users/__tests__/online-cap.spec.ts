import { UsersService } from '../users.service';

describe('UsersService.getOnlineUsers cap', () => {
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
    expect(qb.take).toHaveBeenCalledWith(200);
  });
});
