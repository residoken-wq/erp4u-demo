import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { HelpService, getVietnamDate } from '../help.service';
import { HelpController } from '../help.controller';
import { CreateFeedbackDto } from '../dto/create-feedback.dto';

describe('HelpModule Unit Tests (KH-T4)', () => {
  let helpService: HelpService;
  let helpController: HelpController;
  let mockFeedbackRepo: {
    query: jest.Mock;
  };
  let mockPermCacheService: {
    hasAny: jest.Mock;
  };

  beforeEach(() => {
    mockFeedbackRepo = {
      query: jest.fn(),
    };
    mockPermCacheService = {
      hasAny: jest.fn(),
    };
    helpService = new HelpService(mockFeedbackRepo as any);
    helpController = new HelpController(helpService, mockPermCacheService as any);
  });

  describe('Vietnam Date Helper', () => {
    it('calculates Vietnam date (UTC+7) correctly', () => {
      // 2026-11-30 18:00:00 UTC = 2026-12-01 01:00:00 in Vietnam (UTC+7)
      const date = new Date('2026-11-30T18:00:00.000Z');
      const vnDate = getVietnamDate(date);
      expect(vnDate).toBe('2026-12-01');

      // 2026-11-30 02:00:00 UTC = 2026-11-30 09:00:00 in Vietnam (UTC+7)
      const date2 = new Date('2026-11-30T02:00:00.000Z');
      const vnDate2 = getVietnamDate(date2);
      expect(vnDate2).toBe('2026-11-30');
    });
  });

  describe('POST /help/feedback - Validation and Upsert', () => {
    it('rejects invalid articleId format with 400 Bad Request', async () => {
      const invalidIds = [
        '',
        '   ',
        '-invalid-start',
        '_invalid-start',
        'invalid spaces in id',
        'special@char',
        'a'.repeat(65), // > 64 chars
      ];

      for (const articleId of invalidIds) {
        const dto = { articleId, kind: 'up' } as CreateFeedbackDto;
        await expect(helpService.recordFeedback(dto)).rejects.toThrow(BadRequestException);
        await expect(helpController.submitFeedback(dto)).rejects.toThrow(BadRequestException);
      }
      expect(mockFeedbackRepo.query).not.toHaveBeenCalled();
    });

    it('rejects invalid kind with 400 Bad Request', async () => {
      const invalidKinds = ['like', 'dislike', 'yes', 'no', '', null, 123] as any[];

      for (const kind of invalidKinds) {
        const dto = { articleId: 'COR-001', kind } as CreateFeedbackDto;
        await expect(helpService.recordFeedback(dto)).rejects.toThrow(BadRequestException);
        await expect(helpController.submitFeedback(dto)).rejects.toThrow(BadRequestException);
      }
      expect(mockFeedbackRepo.query).not.toHaveBeenCalled();
    });

    it('accepts valid articleId and kind, executing atomic upsert without user identifiers', async () => {
      mockFeedbackRepo.query.mockResolvedValueOnce([]);

      const validDto: CreateFeedbackDto = {
        articleId: 'SAL_001-v2',
        kind: 'up',
      };

      const result = await helpController.submitFeedback(validDto);
      expect(result).toEqual({ success: true });

      expect(mockFeedbackRepo.query).toHaveBeenCalledTimes(1);
      const [sql, params] = mockFeedbackRepo.query.mock.calls[0];

      // Verify SQL atomic upsert
      expect(sql).toContain('INSERT INTO "help_article_feedback_daily"');
      expect(sql).toContain('ON CONFLICT ("article_id", "day", "kind")');
      expect(sql).toContain('DO UPDATE SET "count" = "help_article_feedback_daily"."count" + 1');

      // Verify params: only [articleId, day, kind] - NO user id, NO ip, NO session
      expect(params).toHaveLength(3);
      expect(params[0]).toBe('SAL_001-v2');
      expect(params[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(params[2]).toBe('up');
    });

    it('executes atomic upsert for kind "down"', async () => {
      mockFeedbackRepo.query.mockResolvedValueOnce([]);

      const dto: CreateFeedbackDto = {
        articleId: 'INV-100',
        kind: 'down',
      };

      const result = await helpController.submitFeedback(dto);
      expect(result).toEqual({ success: true });

      const [, params] = mockFeedbackRepo.query.mock.calls[0];
      expect(params[0]).toBe('INV-100');
      expect(params[2]).toBe('down');
    });
  });

  describe('GET /help/feedback/summary - SYSTEM:view permission and output', () => {
    it('requires SYSTEM:view permission and rejects unauthorized users with 403 Forbidden', async () => {
      mockPermCacheService.hasAny.mockResolvedValue(false); // User lacks SYSTEM:view

      const unprivilegedUser = { id: 10, username: 'staff1', groupId: 2 };

      await expect(
        helpController.getSummary(undefined, undefined, { user: unprivilegedUser }),
      ).rejects.toThrow(ForbiddenException);

      expect(mockFeedbackRepo.query).not.toHaveBeenCalled();
    });

    it('allows users with SYSTEM:view permission to view summary', async () => {
      mockPermCacheService.hasAny.mockResolvedValue(true); // User has SYSTEM:view

      const adminUser = { id: 1, username: 'admin', groupId: 1 };
      mockFeedbackRepo.query.mockResolvedValueOnce([
        { articleId: 'COR-001', up: '5', down: '1', total: '6' },
        { articleId: 'SAL-002', up: '12', down: '0', total: '12' },
      ]);

      const result = await helpController.getSummary(undefined, undefined, { user: adminUser });

      expect(result).toEqual([
        { articleId: 'COR-001', up: 5, down: 1, total: 6 },
        { articleId: 'SAL-002', up: 12, down: 0, total: 12 },
      ]);

      // Confirm query returns only article summary without user details
      const [sql] = mockFeedbackRepo.query.mock.calls[0];
      expect(sql).toContain('SELECT');
      expect(sql).toContain('"article_id" AS "articleId"');
      expect(sql).toContain('GROUP BY "article_id"');
    });

    it('validates date format of from and to query params with 400 Bad Request', async () => {
      mockPermCacheService.hasAny.mockResolvedValue(true);
      const adminUser = { id: 1, username: 'admin', groupId: 1 };

      await expect(
        helpController.getSummary('invalid-date', undefined, { user: adminUser }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        helpController.getSummary(undefined, 'not-a-date', { user: adminUser }),
      ).rejects.toThrow(BadRequestException);
    });

    it('passes valid from and to query params to query', async () => {
      mockPermCacheService.hasAny.mockResolvedValue(true);
      const adminUser = { id: 1, username: 'admin', groupId: 1 };
      mockFeedbackRepo.query.mockResolvedValueOnce([]);

      await helpController.getSummary('2026-11-01', '2026-11-30', { user: adminUser });

      expect(mockFeedbackRepo.query).toHaveBeenCalledTimes(1);
      const [, params] = mockFeedbackRepo.query.mock.calls[0];
      expect(params).toEqual(['2026-11-01', '2026-11-30']);
    });
  });
});
