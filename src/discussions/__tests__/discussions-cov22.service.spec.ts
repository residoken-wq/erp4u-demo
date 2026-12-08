jest.mock('sanitize-html', () =>
  jest.fn((html: string) =>
    typeof html === 'string'
      ? html
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, '')
          .trim()
      : '',
  ),
);

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DiscussionsService } from '../discussions.service';

describe('DiscussionsService (COV22)', () => {
  const createDeps = () => {
    const repo: any = {
      createQueryBuilder: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => ({ id: d.id ?? 1, ...d })),
      delete: jest.fn(async () => ({ affected: 1 })),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    const commentRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (c: any) => ({ id: c.id ?? 10, ...c })),
      findOne: jest.fn(),
      find: jest.fn(async () => []),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    const readRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (r: any) => ({ id: r.id ?? 100, ...r })),
      findOne: jest.fn(async () => null),
      find: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    const userRepo: any = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
    };
    const notificationsService: any = {
      create: jest.fn(async () => ({})),
    };
    const permCache: any = {
      hasAny: jest.fn(async (groupId: number) => groupId === 99),
    };

    const service = new DiscussionsService(
      repo,
      commentRepo,
      readRepo,
      userRepo,
      notificationsService,
      permCache,
    );

    return { service, repo, commentRepo, readRepo, userRepo, notificationsService, permCache };
  };

  const makeQb = (opts?: {
    withRaw?: boolean;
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
    if (opts?.withRaw !== false) {
      qb.getRawAndEntities = jest.fn().mockResolvedValue({
        entities: opts?.entities ?? [],
        raw: opts?.raw ?? [],
      });
    }
    return qb;
  };

  describe('isModerator', () => {
    it('returns false for null user or missing groupId/group_id', async () => {
      const { service, permCache } = createDeps();
      await expect(service.isModerator(null)).resolves.toBe(false);
      await expect(service.isModerator({ id: 1 })).resolves.toBe(false);
      expect(permCache.hasAny).not.toHaveBeenCalled();
    });

    it('checks SYSTEM:update via group_id fallback', async () => {
      const { service, permCache } = createDeps();
      await expect(service.isModerator({ id: 2, group_id: 99 })).resolves.toBe(true);
      await expect(service.isModerator({ id: 3, group_id: 2 })).resolves.toBe(false);
      expect(permCache.hasAny).toHaveBeenCalledWith(99, [{ module: 'SYSTEM', action: 'update' }]);
    });
  });

  describe('filterValidMentionedUsers', () => {
    it('returns [] for null, empty, invalid tokens, or self-only mentions', async () => {
      const { service, userRepo } = createDeps();
      await expect(service.filterValidMentionedUsers(null, 1, 5)).resolves.toEqual([]);
      await expect(service.filterValidMentionedUsers('', 1, 5)).resolves.toEqual([]);
      await expect(service.filterValidMentionedUsers('0, -1, abc, 5', 1, 5)).resolves.toEqual([]);
      expect(userRepo.find).not.toHaveBeenCalled();
    });

    it('returns all active users for public discussions and filters group/moderator for private discussions', async () => {
      const { service, userRepo } = createDeps();

      userRepo.find.mockResolvedValueOnce([]);
      await expect(service.filterValidMentionedUsers([2, 3], 4, 1)).resolves.toEqual([]);

      const active = [
        { id: 2, group_id: 4, is_active: true },
        { id: 3, group_id: 8, is_active: true },
        { id: 4, group_id: 99, is_active: true },
      ];
      userRepo.find.mockResolvedValueOnce(active);
      await expect(service.filterValidMentionedUsers([2, 3, 4], null, 1)).resolves.toEqual(active);

      userRepo.find.mockResolvedValueOnce(active);
      const filtered = await service.filterValidMentionedUsers('2, 3, 4', 4, 1);
      expect(filtered.map((u) => u.id)).toEqual([2, 4]);
    });
  });

  describe('findAll', () => {
    it('handles moderator filter, search query, pagination clamps, and is_new computation', async () => {
      const { service, repo } = createDeps();
      const t1 = new Date('2026-12-01T08:00:00.000Z');
      const t2 = new Date('2026-12-02T08:00:00.000Z');
      const t3 = new Date('2026-12-03T08:00:00.000Z');

      const qb = makeQb({
        total: 3,
        entities: [
          { id: 1, creator_id: 10, created_at: t1, edited_at: null },
          { id: 2, creator_id: 11, created_at: t1, edited_at: t2 },
          { id: 3, creator_id: 12, created_at: t1, edited_at: null },
        ],
        raw: [
          {
            d_comment_count: '2',
            d_view_count: '5',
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
      repo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.findAll(
        { id: 10, groupId: 99 },
        { page: 0, limit: 200, q: '  kế hoạch  ', group_id: 5 },
      );

      expect(qb.andWhere).toHaveBeenCalledWith('d.group_id = :groupId', { groupId: 5 });
      expect(qb.andWhere).toHaveBeenCalledWith('LOWER(d.title) LIKE LOWER(:q)', { q: '%kế hoạch%' });
      expect(qb.skip).toHaveBeenCalledWith(0);
      expect(qb.take).toHaveBeenCalledWith(50);
      expect(res.data[0]).toMatchObject({ is_new: true, can_edit: true, can_delete: true, can_pin: true });
      expect(res.data[1]).toMatchObject({ is_new: false, can_edit: false, can_delete: true, can_pin: true });
      expect(res.data[2]).toMatchObject({ is_new: true, comment_count: 0, view_count: 0 });
    });

    it('restricts non-moderator scope and supports getMany fallback', async () => {
      const { service, repo } = createDeps();
      const qbNoGroup = makeQb({
        withRaw: false,
        total: 1,
        many: [{ id: 10, creator_id: 5, views_count: 4, comments: [{ id: 1 }] }],
      });
      repo.createQueryBuilder.mockReturnValueOnce(qbNoGroup);

      const resNoGroup = await service.findAll({ id: 5 }, { limit: -10 });
      expect(qbNoGroup.andWhere).toHaveBeenCalledWith('d.group_id IS NULL');
      expect(qbNoGroup.take).toHaveBeenCalledWith(1);
      expect(resNoGroup.data[0]).toMatchObject({
        comment_count: 1,
        view_count: 4,
        is_new: false,
        can_edit: true,
        can_pin: false,
      });

      const qbWithGroup = makeQb({ total: 0 });
      repo.createQueryBuilder.mockReturnValueOnce(qbWithGroup);
      await service.findAll({ id: 5, group_id: 3 }, { group_id: 3 });
      expect(qbWithGroup.andWhere).toHaveBeenCalledWith(
        '(d.group_id IS NULL OR d.group_id = :userGroupId)',
        { userGroupId: 3 },
      );
    });
  });

  describe('findOne', () => {
    it('throws 404 when missing or cross-group for non-moderator', async () => {
      const { service, repo } = createDeps();
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne(1, { id: 1 })).rejects.toThrow(NotFoundException);

      repo.findOne.mockResolvedValueOnce({ id: 2, group_id: 7, creator_id: 9 });
      await expect(service.findOne(2, { id: 1, groupId: 3 })).rejects.toThrow(NotFoundException);
    });

    it('sorts comments, upserts read record, and handles anonymous user', async () => {
      const { service, repo, readRepo } = createDeps();
      const d1 = new Date('2026-12-01T10:00:00.000Z');
      const d2 = new Date('2026-12-02T10:00:00.000Z');

      repo.findOne.mockResolvedValueOnce({
        id: 5,
        group_id: null,
        creator_id: 1,
        comments: [
          { id: 2, user_id: 2, created_at: d2 },
          { id: 1, user_id: 1, created_at: d1 },
        ],
      });
      readRepo.findOne.mockResolvedValueOnce(null);
      readRepo.count.mockResolvedValueOnce(3);

      const res = await service.findOne(5, { id: 1, groupId: 2 });
      expect(readRepo.save).toHaveBeenCalledTimes(1);
      expect(res.comments.map((c: any) => c.id)).toEqual([1, 2]);
      expect(res.comments[0]).toMatchObject({ can_edit: true, can_delete: true });
      expect(res.comments[1]).toMatchObject({ can_edit: false, can_delete: false });

      // Existing read record is updated in-place
      const existingRead = { id: 77, discussion_id: 6, user_id: 1, last_read_at: d1 };
      repo.findOne.mockResolvedValueOnce({ id: 6, group_id: null, creator_id: 1 });
      readRepo.findOne.mockResolvedValueOnce(existingRead);
      await service.findOne(6, { id: 1 });
      expect(readRepo.save).toHaveBeenCalledWith(existingRead);

      // Anonymous user skips read upsert
      repo.findOne.mockResolvedValueOnce({ id: 7, group_id: null, creator_id: 1 });
      readRepo.findOne.mockClear();
      readRepo.save.mockClear();
      await service.findOne(7, null);
      expect(readRepo.findOne).not.toHaveBeenCalled();
      expect(readRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('rejects ANNOUNCEMENT type, empty sanitized content, and cross-group non-moderator', async () => {
      const { service } = createDeps();

      await expect(
        service.create({ title: 'T', content: 'Body', type: 'ANNOUNCEMENT' } as any, { id: 1 }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({ title: 'T', content: '  <script>alert(1)</script>  ' } as any, { id: 1 }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({ title: 'T', content: '<p>Nội dung</p>', group_id: 9 } as any, { id: 1, groupId: 2 }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('creates discussion, records read, notifies mentions and group members without duplicates', async () => {
      const { service, repo, readRepo, userRepo, notificationsService } = createDeps();
      userRepo.find
        .mockResolvedValueOnce([{ id: 2, group_id: 4, is_active: true }])
        .mockResolvedValueOnce([
          { id: 1, group_id: 4, is_active: true },
          { id: 2, group_id: 4, is_active: true },
          { id: 3, group_id: 4, is_active: true },
        ]);

      const saved = await service.create(
        {
          title: '  Kế hoạch demo  ',
          content: '<p>Nội dung thảo luận</p>',
          group_id: 4,
          mentioned_user_ids: [2],
        } as any,
        { id: 1, groupId: 4, full_name: 'Nhân viên Test 01' },
      );

      expect(repo.save).toHaveBeenCalledTimes(1);
      expect(saved.title).toBe('Kế hoạch demo');
      expect(saved.content).toBe('Nội dung thảo luận');
      expect(readRepo.save).toHaveBeenCalledTimes(1);
      expect(notificationsService.create).toHaveBeenCalledTimes(2);
      expect(notificationsService.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ user_id: 2, title: '📢 Có người nhắc đến bạn' }),
      );
      expect(notificationsService.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ user_id: 3, title: '💬 Thảo luận mới trong nhóm' }),
      );
    });
  });

  describe('update, remove, pin', () => {
    it('enforces update guards (ANNOUNCEMENT, 404, cross-group, creator-only, empty content) and updates valid fields', async () => {
      const { service, repo } = createDeps();

      await expect(service.update(1, { type: 'ANNOUNCEMENT' } as any, { id: 1 })).rejects.toThrow(
        BadRequestException,
      );

      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.update(1, { title: 'A' } as any, { id: 1 })).rejects.toThrow(NotFoundException);

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 8, creator_id: 1 });
      await expect(service.update(1, { title: 'A' } as any, { id: 1, groupId: 2 })).rejects.toThrow(
        NotFoundException,
      );

      // Even moderator cannot edit someone else's discussion
      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 2, creator_id: 5 });
      await expect(service.update(1, { title: 'A' } as any, { id: 99, groupId: 99 })).rejects.toThrow(
        ForbiddenException,
      );

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 2, creator_id: 5 });
      await expect(
        service.update(1, { content: '<script>x()</script>' } as any, { id: 5, groupId: 2 }),
      ).rejects.toThrow(BadRequestException);

      const disc = { id: 1, group_id: 2, creator_id: 5, title: 'Old', content: 'Old', comments: [] };
      repo.findOne.mockResolvedValueOnce(disc).mockResolvedValueOnce(disc);
      await service.update(1, { title: '  New Title  ', content: '<p>New Body</p>' } as any, {
        id: 5,
        groupId: 2,
      });
      expect(disc.title).toBe('New Title');
      expect(disc.content).toBe('New Body');
      expect((disc as any).edited_at).toBeInstanceOf(Date);
    });

    it('enforces remove guards and cascades reads + comments deletion', async () => {
      const { service, repo, readRepo, commentRepo } = createDeps();

      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.remove(1, { id: 1 })).rejects.toThrow(NotFoundException);

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 8, creator_id: 1 });
      await expect(service.remove(1, { id: 1, groupId: 2 })).rejects.toThrow(NotFoundException);

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 2, creator_id: 1 });
      await expect(service.remove(1, { id: 2, groupId: 2 })).rejects.toThrow(ForbiddenException);

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 2, creator_id: 1 });
      await service.remove(1, { id: 99, groupId: 99 });
      expect(readRepo.delete).toHaveBeenCalledWith({ discussion_id: 1 });
      expect(commentRepo.delete).toHaveBeenCalledWith({ discussion_id: 1 });
      expect(repo.delete).toHaveBeenCalledWith(1);
    });

    it('enforces moderator-only pin and toggles is_pinned', async () => {
      const { service, repo } = createDeps();

      await expect(service.pin(1, true, { id: 1, groupId: 2 })).rejects.toThrow(ForbiddenException);

      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.pin(1, true, { id: 99, groupId: 99 })).rejects.toThrow(NotFoundException);

      const disc = { id: 1, group_id: null, creator_id: 2, comments: [] };
      repo.findOne.mockResolvedValueOnce(disc).mockResolvedValueOnce(disc);
      await service.pin(1, false, { id: 99, groupId: 99 });
      expect(repo.update).toHaveBeenCalledWith(1, { is_pinned: false });
    });
  });

  describe('comments lifecycle', () => {
    it('validates addComment guards and deduplicates notifications', async () => {
      const { service, repo, commentRepo, readRepo, userRepo, notificationsService } = createDeps();

      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.addComment(1, { content: 'hi' } as any, { id: 1 })).rejects.toThrow(
        NotFoundException,
      );

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 7, creator_id: 2 });
      await expect(service.addComment(1, { content: 'hi' } as any, { id: 1, groupId: 2 })).rejects.toThrow(
        NotFoundException,
      );

      repo.findOne.mockResolvedValueOnce({ id: 1, group_id: 2, creator_id: 2 });
      await expect(
        service.addComment(1, { content: '  <script>x</script>  ' } as any, { id: 1, groupId: 2 }),
      ).rejects.toThrow(BadRequestException);

      const discussion = { id: 10, title: 'Topic Demo', group_id: 2, creator_id: 1, comments: [] };
      repo.findOne.mockResolvedValue(discussion);
      const existingCommentRead = { id: 88, discussion_id: 10, user_id: 4, last_read_at: new Date(0) };
      readRepo.findOne.mockResolvedValueOnce(existingCommentRead).mockResolvedValueOnce(existingCommentRead);
      commentRepo.find.mockResolvedValueOnce([{ user_id: 3 }, { user_id: 4 }]);
      userRepo.find
        .mockResolvedValueOnce([{ id: 1, group_id: 2, is_active: true }])
        .mockResolvedValueOnce([
          { id: 1, group_id: 2, is_active: true },
          { id: 3, group_id: 2, is_active: true },
        ]);

      await service.addComment(
        10,
        { content: '<p>Bình luận test</p>', mentioned_user_ids: [1] } as any,
        { id: 4, groupId: 2, username: 'nv04' },
      );

      expect(readRepo.save).toHaveBeenCalledWith(existingCommentRead);

      expect(notificationsService.create).toHaveBeenCalledTimes(2);
      expect(notificationsService.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ user_id: 1, title: '📢 Có người nhắc đến bạn' }),
      );
      expect(notificationsService.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ user_id: 3, title: '💬 Bình luận mới' }),
      );
    });

    it('enforces updateComment guards and saves edited comment', async () => {
      const { service, repo, commentRepo } = createDeps();

      commentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 1 })).rejects.toThrow(
        NotFoundException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 2 })).rejects.toThrow(
        NotFoundException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 8 });
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 2, groupId: 3 })).rejects.toThrow(
        NotFoundException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 3 });
      await expect(service.updateComment(1, { content: 'ok' } as any, { id: 99, groupId: 99 })).rejects.toThrow(
        ForbiddenException,
      );

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 3 });
      await expect(service.updateComment(1, { content: '   ' } as any, { id: 2, groupId: 3 })).rejects.toThrow(
        BadRequestException,
      );

      const comment = { id: 1, discussion_id: 5, user_id: 2, content: 'old' };
      commentRepo.findOne.mockResolvedValueOnce(comment);
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 3 });
      const updated = await service.updateComment(1, { content: '<b>Đã sửa</b>' } as any, {
        id: 2,
        groupId: 3,
      });
      expect(updated.content).toBe('Đã sửa');
      expect(updated.edited_at).toBeInstanceOf(Date);
    });

    it('enforces removeComment guards for author and moderator', async () => {
      const { service, repo, commentRepo } = createDeps();

      commentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.removeComment(1, { id: 1 })).rejects.toThrow(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.removeComment(1, { id: 2 })).rejects.toThrow(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 8 });
      await expect(service.removeComment(1, { id: 2, groupId: 3 })).rejects.toThrow(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 3 });
      await expect(service.removeComment(1, { id: 3, groupId: 3 })).rejects.toThrow(ForbiddenException);

      commentRepo.findOne.mockResolvedValueOnce({ id: 1, discussion_id: 5, user_id: 2 });
      repo.findOne.mockResolvedValueOnce({ id: 5, group_id: 3 });
      await service.removeComment(1, { id: 99, groupId: 99 });
      expect(commentRepo.delete).toHaveBeenCalledWith(1);
    });
  });
});
