import { In } from 'typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AnnouncementsService } from '../announcements.service';
import { AnnouncementType } from '../announcement.entity';

jest.mock('../../common/security/html-sanitizer', () => ({
  sanitizeHtmlContent: jest.fn((html: string) => `sanitized:${html}`),
}));

import { sanitizeHtmlContent } from '../../common/security/html-sanitizer';

describe('AnnouncementsService (TEST-COV16)', () => {
  let service: AnnouncementsService;
  let announcementRepo: any;
  let readRepo: any;
  let qb: any;
  let permCache: any;

  beforeEach(() => {
    jest.clearAllMocks();
    qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
      getOne: jest.fn().mockResolvedValue(null),
    };
    announcementRepo = {
      createQueryBuilder: jest.fn(() => qb),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 10, ...d })),
      update: jest.fn(async () => ({ affected: 1 })),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    readRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    };
    permCache = {
      hasAny: jest.fn().mockResolvedValue(true),
    };
    service = new AnnouncementsService(announcementRepo, readRepo, permCache);
  });

  describe('admin CRUD methods', () => {
    it('findAll filters by type and is_active=false and orders by pinned/created_at', async () => {
      const rows = [{ id: 1, title: 'Thông báo Test 01' }];
      announcementRepo.find.mockResolvedValueOnce(rows);

      const res = await service.findAll({
        type: AnnouncementType.IMPORTANT,
        is_active: false,
      });

      expect(res).toEqual(rows);
      expect(announcementRepo.find).toHaveBeenCalledWith({
        where: { type: AnnouncementType.IMPORTANT, is_active: false },
        relations: ['creator'],
        order: { is_pinned: 'DESC', created_at: 'DESC' },
      });
    });

    it('findAll throws ForbiddenException when user lacks USERS:view', async () => {
      permCache.hasAny.mockResolvedValueOnce(false);
      await expect(
        service.findAll(undefined, { id: 2, groupId: 5 }),
      ).rejects.toThrow(ForbiddenException);
      expect(announcementRepo.find).not.toHaveBeenCalled();
    });

    it('findOne returns null when announcement does not exist', async () => {
      announcementRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne(999)).resolves.toBeNull();
      expect(announcementRepo.findOne).toHaveBeenCalledWith({
        where: { id: 999 },
        relations: ['creator'],
      });
    });

    it('create skips sanitizer when content is empty and saves entity', async () => {
      const payload = { title: 'Thông báo không nội dung' };
      const res = await service.create(payload);

      expect(sanitizeHtmlContent).not.toHaveBeenCalled();
      expect(announcementRepo.create).toHaveBeenCalledWith(payload);
      expect(res).toMatchObject({ id: 10, title: 'Thông báo không nội dung' });
    });

    it('create sanitizes content when provided', async () => {
      const payload = { title: 'Thông báo có HTML', content: '<p>Xin chào</p>' };
      await service.create(payload);

      expect(sanitizeHtmlContent).toHaveBeenCalledWith('<p>Xin chào</p>');
      expect(announcementRepo.create).toHaveBeenCalledWith({
        title: 'Thông báo có HTML',
        content: 'sanitized:<p>Xin chào</p>',
      });
    });

    it('update skips sanitizer when content omitted and returns findOne result', async () => {
      const updated = { id: 3, title: 'Đã cập nhật' };
      announcementRepo.findOne.mockResolvedValueOnce(updated);

      const res = await service.update(3, { title: 'Đã cập nhật' });

      expect(sanitizeHtmlContent).not.toHaveBeenCalled();
      expect(announcementRepo.update).toHaveBeenCalledWith(3, { title: 'Đã cập nhật' });
      expect(res).toEqual(updated);
    });

    it('update sanitizes content when provided', async () => {
      announcementRepo.findOne.mockResolvedValueOnce({ id: 3 });
      await service.update(3, { content: '<b>Mới</b>' });

      expect(sanitizeHtmlContent).toHaveBeenCalledWith('<b>Mới</b>');
      expect(announcementRepo.update).toHaveBeenCalledWith(3, {
        content: 'sanitized:<b>Mới</b>',
      });
    });

    it('delete removes announcement without user and returns success', async () => {
      const res = await service.delete(7);
      expect(announcementRepo.delete).toHaveBeenCalledWith(7);
      expect(res).toEqual({ success: true });
    });
  });

  describe('employee read/unread flows', () => {
    it('findActiveForUser maps is_read flags accurately and applies group filter', async () => {
      qb.getMany.mockResolvedValueOnce([
        { id: 1, title: 'Đã đọc' },
        { id: 2, title: 'Chưa đọc' },
      ]);
      readRepo.find.mockResolvedValueOnce([{ announcement_id: 1 }]);

      const res = await service.findActiveForUser(42, 3);

      expect(qb.andWhere).toHaveBeenCalledWith(
        '(a.target_group_ids IS NULL OR :groupId = ANY(a.target_group_ids))',
        { groupId: 3 },
      );
      expect(res).toEqual([
        { id: 1, title: 'Đã đọc', is_read: true },
        { id: 2, title: 'Chưa đọc', is_read: false },
      ]);
    });

    it('findActiveForUser skips read query when active list is empty', async () => {
      qb.getMany.mockResolvedValueOnce([]);

      const res = await service.findActiveForUser(42, 3);

      expect(res).toEqual([]);
      expect(readRepo.find).not.toHaveBeenCalled();
    });

    it('findActiveForUser queries readRepo with In(ids) and ignores old inactive read records', async () => {
      const allReadRows = [
        { user_id: 42, announcement_id: 999 }, // thông báo cũ không còn hiệu lực
        { user_id: 42, announcement_id: 10 },
      ];
      qb.getMany.mockResolvedValueOnce([
        { id: 10, title: 'Đang hiệu lực - đã đọc' },
        { id: 11, title: 'Đang hiệu lực - chưa đọc' },
      ]);
      readRepo.find.mockImplementationOnce(async ({ where }: any) => {
        const ids: number[] = where.announcement_id?.value ?? [];
        return allReadRows
          .filter(r => r.user_id === where.user_id && ids.includes(r.announcement_id))
          .map(r => ({ announcement_id: r.announcement_id }));
      });

      const res = await service.findActiveForUser(42, 3);

      expect(readRepo.find).toHaveBeenCalledWith({
        where: { user_id: 42, announcement_id: In([10, 11]) },
        select: ['announcement_id'],
      });
      expect(res).toEqual([
        { id: 10, title: 'Đang hiệu lực - đã đọc', is_read: true },
        { id: 11, title: 'Đang hiệu lực - chưa đọc', is_read: false },
      ]);
    });

    it('findActiveForUser and findUnreadForUser select and return only safe creator summary', async () => {
      qb.getMany.mockResolvedValue([
        {
          id: 1,
          title: 'Có người tạo',
          creator: {
            id: 7,
            username: 'demo_user',
            full_name: 'Nhân viên Demo 01',
            email: 'demo@example.com',
            ip_address: '127.0.0.1',
            device_info: 'Browser',
            group_id: 1,
            is_active: true,
          },
        },
        {
          id: 2,
          title: 'Không có người tạo',
          creator: null,
        },
      ]);
      readRepo.find.mockResolvedValue([{ announcement_id: 1 }]);

      const active = await service.findActiveForUser(42, 3);
      expect(qb.leftJoinAndSelect).not.toHaveBeenCalled();
      expect(qb.leftJoin).toHaveBeenCalledWith('a.creator', 'creator');
      expect(qb.addSelect).toHaveBeenCalledWith(['creator.id', 'creator.full_name']);
      expect(active[0].creator).toEqual({ id: 7, full_name: 'Nhân viên Demo 01' });
      expect(active[1].creator).toBeNull();

      readRepo.find.mockResolvedValueOnce([]);
      const unread = await service.findUnreadForUser(42, 3);
      expect(unread).toHaveLength(2);
      expect(unread[0].creator).toEqual({ id: 7, full_name: 'Nhân viên Demo 01' });
      expect(unread[1].creator).toBeNull();
    });

    it('findActiveForUser restricts to target_group_ids IS NULL when groupId omitted', async () => {
      qb.getMany.mockResolvedValueOnce([]);
      await service.findActiveForUser(42);
      expect(qb.andWhere).toHaveBeenCalledWith('a.target_group_ids IS NULL');
    });

    it('findUnreadForUser and getUnreadCount return only unread announcements', async () => {
      qb.getMany.mockResolvedValue([
        { id: 1, title: 'A1' },
        { id: 2, title: 'A2' },
        { id: 3, title: 'A3' },
      ]);
      readRepo.find.mockResolvedValue([{ announcement_id: 2 }]);

      const unread = await service.findUnreadForUser(15, 2);
      expect(unread.map((a) => a.id)).toEqual([1, 3]);

      const count = await service.getUnreadCount(15, 2);
      expect(count).toBe(2);
    });

    it('markAsRead throws NotFoundException when announcement is outside user scope', async () => {
      qb.getOne.mockResolvedValueOnce(null);
      await expect(service.markAsRead(88, 15, 2)).rejects.toThrow(NotFoundException);
      expect(readRepo.save).not.toHaveBeenCalled();
    });

    it('markAsRead creates read record when unread and is idempotent when already read', async () => {
      qb.getOne.mockResolvedValue({ id: 5 });
      readRepo.findOne.mockResolvedValueOnce(null);

      await expect(service.markAsRead(5, 15, 2)).resolves.toEqual({ success: true });
      expect(readRepo.save).toHaveBeenCalledTimes(1);

      readRepo.findOne.mockResolvedValueOnce({ id: 99, announcement_id: 5, user_id: 15 });
      await expect(service.markAsRead(5, 15, 2)).resolves.toEqual({ success: true });
      expect(readRepo.save).toHaveBeenCalledTimes(1);
    });

    it('markAllAsRead saves only unread active announcements', async () => {
      qb.getMany.mockResolvedValueOnce([{ id: 1 }, { id: 2 }, { id: 3 }]);
      readRepo.find.mockResolvedValueOnce([{ announcement_id: 1 }]);

      const res = await service.markAllAsRead(20, 4);

      expect(readRepo.save).toHaveBeenCalledWith([
        { announcement_id: 2, user_id: 20 },
        { announcement_id: 3, user_id: 20 },
      ]);
      expect(res).toEqual({ success: true, marked: 2 });
    });

    it('markAllAsRead skips save when all active announcements are already read or list is empty', async () => {
      qb.getMany.mockResolvedValueOnce([{ id: 1 }]);
      readRepo.find.mockResolvedValueOnce([{ announcement_id: 1 }]);

      const res = await service.markAllAsRead(20);

      expect(readRepo.save).not.toHaveBeenCalled();
      expect(res).toEqual({ success: true, marked: 0 });
    });
  });
});
