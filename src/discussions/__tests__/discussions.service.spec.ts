import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DiscussionsService } from '../discussions.service';

describe('DiscussionsService (coverage)', () => {
  const createDeps = () => {
    const repo = {
      createQueryBuilder: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 1, ...d })),
      delete: jest.fn(async () => ({ affected: 1 })),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    const commentRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (c) => ({ id: 10, ...c })),
      findOne: jest.fn(),
      find: jest.fn(async () => []),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    const readRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (r) => ({ id: 100, ...r })),
      findOne: jest.fn(async () => null),
      find: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    const userRepo = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
    };
    const notificationsService = {
      create: jest.fn(async () => ({})),
    };
    const permCache = {
      hasAny: jest.fn(async (groupId: number) => groupId === 99),
    };

    const service = new DiscussionsService(
      repo as any,
      commentRepo as any,
      readRepo as any,
      userRepo as any,
      notificationsService as any,
      permCache as any,
    );

    return { service, repo, commentRepo, readRepo, userRepo, notificationsService, permCache };
  };

  const makeListQueryBuilder = (opts?: {
    withRawAndEntities?: boolean;
    total?: number;
    entities?: any[];
    raw?: any[];
    many?: any[];
  }) => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(opts?.total ?? 0),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(opts?.many ?? []),
    };
    if (opts?.withRawAndEntities !== false) {
      qb.getRawAndEntities = jest.fn().mockResolvedValue({
        entities: opts?.entities ?? [],
        raw: opts?.raw ?? [],
      });
    }
    return qb;
  };

  describe('filterValidMentionedUsers', () => {
    it('handles empty input, comma-separated strings, inactive results, and public discussions', async () => {
      const { service, userRepo } = createDeps();

      await expect(service.filterValidMentionedUsers(null, 1, 10)).resolves.toEqual([]);
      await expect(service.filterValidMentionedUsers('abc, 0, -2, 10', 1, 10)).resolves.toEqual([]);
      expect(userRepo.find).not.toHaveBeenCalled();

      userRepo.find.mockResolvedValueOnce([]);
      await expect(service.filterValidMentionedUsers('2, 3', 1, 10)).resolves.toEqual([]);

      const active = [{ id: 2, group_id: 5 }, { id: 3, group_id: 6 }];
      userRepo.find.mockResolvedValueOnce(active);
      await expect(service.filterValidMentionedUsers('2, 3, 10', null, 10)).resolves.toEqual(active);
    });
  });

  describe('findAll', () => {
    it('applies moderator filters, search query, pagination clamps, and computes is_new flags', async () => {
      const { service, repo } = createDeps();
      const t1 = new Date('2026-12-01T10:00:00.000Z');
      const t2 = new Date('2026-12-02T10:00:00.000Z');
      const t3 = new Date('2026-12-03T10:00:00.000Z');

      const qb = makeListQueryBuilder({
        total: 3,
        entities: [
          { id: 1, creator_id: 5, created_at: t1, edited_at: null },
          { id: 2, creator_id: 6, created_at: t1, edited_at: t2 },
          { id: 3, creator_id: 7, created_at: t1, edited_at: null },
        ],
        raw: [
          {
            d_comment_count: '2',
            d_view_count: '4',
            d_latest_comment_at: t3.toISOString(),
            d_user_last_read_at: t2.toISOString(),
          },
          {
            d_comment_count: '0',
            d_view_count: '1',
            d_latest_comment_at: null,
            d_user_last_read_at: t3.toISOString(),
          },
          {},
        ],
      });
      repo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.findAll(
        { id: 5, groupId: 99 },
        { page: 0, limit: 120, q: '  kế hoạch  ', group_id: 4 },
      );

      expect(qb.andWhere).toHaveBeenCalledWith('d.group_id = :groupId', { groupId: 4 });
      expect(qb.andWhere).toHaveBeenCalledWith('LOWER(d.title) LIKE LOWER(:q)', { q: '%kế hoạch%' });
      expect(qb.skip).toHaveBeenCalledWith(0);
      expect(qb.take).toHaveBeenCalledWith(50);
      expect(res).toMatchObject({ total: 3, page: 1, limit: 50 });
      expect(res.data[0]).toMatchObject({
        comment_count: 2,
        view_count: 4,
        is_new: true,
        can_edit: true,
        can_delete: true,
        can_pin: true,
      });
      expect(res.data[1]).toMatchObject({
        is_new: false,
        can_edit: false,
        can_delete: true,
        can_pin: true,
      });
      expect(res.data[2]).toMatchObject({
        is_new: true,
      });
    });

    it('restricts non-moderator without group to public discussions and supports getMany fallback', async () => {
      const { service, repo } = createDeps();
      const qbNoGroup = makeListQueryBuilder({
        withRawAndEntities: false,
        total: 1,
        many: [{ id: 10, creator_id: 8, views_count: 3, comments: [{ id: 1 }] }],
      });
      repo.createQueryBuilder.mockReturnValueOnce(qbNoGroup);

      const resNoGroup = await service.findAll({ id: 8 }, { limit: -5 });
      expect(qbNoGroup.andWhere).toHaveBeenCalledWith('d.group_id IS NULL');
      expect(qbNoGroup.take).toHaveBeenCalledWith(1);
      expect(resNoGroup.data[0]).toMatchObject({
        comment_count: 1,
        view_count: 3,
        is_new: false,
        can_edit: true,
        can_delete: true,
        can_pin: false,
      });

      const qbWithGroup = makeListQueryBuilder({ total: 0 });
      repo.createQueryBuilder.mockReturnValueOnce(qbWithGroup);
      await service.findAll({ id: 8, group_id: 2 }, { group_id: 2 });
      expect(qbWithGroup.andWhere).toHaveBeenCalledWith(
        '(d.group_id IS NULL OR d.group_id = :userGroupId)',
        { userGroupId: 2 },
      );
      expect(qbWithGroup.andWhere).toHaveBeenCalledWith('d.group_id = :groupId', { groupId: 2 });
    });
  });

  describe('findOne, update, remove, pin edge cases', () => {
    it('throws NotFoundException when discussion is missing across methods', async () => {
      const { service, repo } = createDeps();
      repo.findOne.mockResolvedValue(null);

      await expect(service.findOne(1, { id: 1 })).rejects.toThrow(NotFoundException);
      await expect(service.update(1, { title: 'x' } as any, { id: 1 })).rejects.toThrow(NotFoundException);
      await expect(service.remove(1, { id: 1 })).rejects.toThrow(NotFoundException);
      await expect(service.pin(1, true, { id: 1, groupId: 99 })).rejects.toThrow(NotFoundException);
    });

    it('sorts comments, updates existing read record, and maps comment permissions in findOne', async () => {
      const { service, repo, readRepo } = createDeps();
      const later = new Date('2026-12-05T10:00:00.000Z');
      const earlier = new Date('2026-12-04T10:00:00.000Z');
      repo.findOne.mockResolvedValue({
        id: 7,
        group_id: null,
        creator_id: 1,
        comments: [
          { id: 2, user_id: 2, created_at: later },
          { id: 1, user_id: 1, created_at: earlier },
        ],
      });
      const existingRead = { id: 50, discussion_id: 7, user_id: 1, last_read_at: earlier };
      readRepo.findOne.mockResolvedValue(existingRead);
      readRepo.count.mockResolvedValue(9);

      const result = await service.findOne(7, { id: 1, groupId: 2 });

      expect(readRepo.save).toHaveBeenCalledWith(existingRead);
      expect(result.view_count).toBe(9);
      expect(result.comments.map((c: any) => c.id)).toEqual([1, 2]);
      expect(result.comments[0]).toMatchObject({ can_edit: true, can_delete: true });
      expect(result.comments[1]).toMatchObject({ can_edit: false, can_delete: false });
    });

    it('throws 404 on cross-group update/remove and 400 on empty update content', async () => {
      const { service, repo } = createDeps();
      repo.findOne.mockResolvedValue({ id: 5, group_id: 10, creator_id: 1 });

      await expect(service.update(5, { title: 'New' } as any, { id: 1, groupId: 2 })).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.remove(5, { id: 1, groupId: 2 })).rejects.toThrow(NotFoundException);

      repo.findOne.mockResolvedValue({ id: 5, group_id: 2, creator_id: 1 });
      await expect(
        service.update(5, { content: '<script>alert(1)</script>' } as any, { id: 1, groupId: 2 }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('comments lifecycle and mention deduplication', () => {
    it('validates discussion existence, group scope, and content on addComment', async () => {
      const { service, repo } = createDeps();
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.addComment(1, { content: 'hi' } as any, { id: 1 })).rejects.toThrow(
        NotFoundException,
      );

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 8, creator_id: 2 });
      await expect(service.addComment(1, { content: 'hi' } as any, { id: 1, groupId: 3 })).rejects.toThrow(
        NotFoundException,
      );

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 3, creator_id: 2 });
      await expect(
        service.addComment(1, { content: '   <script>bad()</script>  ' } as any, { id: 1, groupId: 3 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('updates existing read record and deduplicates mention vs comment notifications', async () => {
      const { service, repo, commentRepo, readRepo, userRepo, notificationsService } = createDeps();
      const discussion = { id: 12, title: 'Thảo luận Demo', group_id: 4, creator_id: 1 };
      repo.findOne.mockResolvedValue(discussion);
      readRepo.findOne.mockResolvedValue({ id: 88, discussion_id: 12, user_id: 3, last_read_at: new Date(0) });
      commentRepo.find.mockResolvedValue([{ user_id: 2 }, { user_id: 3 }]);
      userRepo.find
        .mockResolvedValueOnce([{ id: 1, group_id: 4, is_active: true }])
        .mockResolvedValueOnce([
          { id: 1, group_id: 4, is_active: true },
          { id: 2, group_id: 4, is_active: true },
        ]);

      await service.addComment(
        12,
        { content: '<p>Chào mọi người</p>', mentioned_user_ids: [1] } as any,
        { id: 3, groupId: 4, full_name: 'Nhân viên Demo 03' },
      );

      // Creator (id 1) gets mention notification once, commenter (id 2) gets comment notification once
      expect(notificationsService.create).toHaveBeenCalledTimes(2);
      expect(notificationsService.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ user_id: 1, title: '📢 Có người nhắc đến bạn' }),
      );
      expect(notificationsService.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ user_id: 2, title: '💬 Bình luận mới' }),
      );
    });

    it('validates updateComment edge cases (404 missing, 404 cross-group, 400 empty)', async () => {
      const { service, repo, commentRepo } = createDeps();
      commentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 1 })).rejects.toThrow(
        NotFoundException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 1 });
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 1 })).rejects.toThrow(
        NotFoundException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 1 });
      repo.findOne.mockResolvedValueOnce({ id: 9, group_id: 5 });
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 1, groupId: 2 })).rejects.toThrow(
        NotFoundException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 1 });
      repo.findOne.mockResolvedValueOnce({ id: 9, group_id: 2 });
      await expect(service.updateComment(1, { content: '   ' } as any, { id: 1, groupId: 2 })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('handles removeComment permissions and errors', async () => {
      const { service, repo, commentRepo } = createDeps();

      commentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.removeComment(1, { id: 1 })).rejects.toThrow(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 1 });
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.removeComment(1, { id: 1 })).rejects.toThrow(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 1 });
      repo.findOne.mockResolvedValueOnce({ id: 9, group_id: 5 });
      await expect(service.removeComment(1, { id: 1, groupId: 2 })).rejects.toThrow(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 1 });
      repo.findOne.mockResolvedValueOnce({ id: 9, group_id: 2 });
      await expect(service.removeComment(1, { id: 2, groupId: 2 })).rejects.toThrow(ForbiddenException);

      // Owner deletes own comment
      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 9, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 9, group_id: 2 });
      await service.removeComment(1, { id: 2, groupId: 2 });
      expect(commentRepo.delete).toHaveBeenCalledWith(1);

      // Moderator deletes someone else's comment
      commentRepo.findOne.mockResolvedValueOnce({ id: 2, discussion_id: 9, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 9, group_id: 2 });
      await service.removeComment(2, { id: 99, groupId: 99 });
      expect(commentRepo.delete).toHaveBeenCalledWith(2);
    });
  });
});
