import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HelpArticleFeedbackDaily } from './entities/help-article-feedback-daily.entity';
import { ARTICLE_ID_REGEX, CreateFeedbackDto } from './dto/create-feedback.dto';

export function getVietnamDate(now: Date = new Date()): string {
  // Vietnam is UTC+7
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const vnTime = new Date(utc + 7 * 3600000);
  const year = vnTime.getFullYear();
  const month = String(vnTime.getMonth() + 1).padStart(2, '0');
  const date = String(vnTime.getDate()).padStart(2, '0');
  return `${year}-${month}-${date}`;
}

export interface ArticleFeedbackSummary {
  articleId: string;
  up: number;
  down: number;
  total: number;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class HelpService {
  constructor(
    @InjectRepository(HelpArticleFeedbackDaily)
    private readonly feedbackRepo: Repository<HelpArticleFeedbackDaily>,
  ) {}

  async recordFeedback(dto: CreateFeedbackDto): Promise<{ success: boolean }> {
    if (!dto || typeof dto.articleId !== 'string' || !ARTICLE_ID_REGEX.test(dto.articleId)) {
      throw new BadRequestException('Mã bài hướng dẫn (articleId) không hợp lệ');
    }
    if (dto.kind !== 'up' && dto.kind !== 'down') {
      throw new BadRequestException("Loại phản hồi (kind) phải là 'up' hoặc 'down'");
    }

    const day = getVietnamDate();

    // Atomic upsert: INSERT ... ON CONFLICT ("article_id", "day", "kind") DO UPDATE SET "count" = "help_article_feedback_daily"."count" + 1
    // Does not save any user identifier (user_id, IP, session, user agent)
    await this.feedbackRepo.query(
      `INSERT INTO "help_article_feedback_daily" ("article_id", "day", "kind", "count") ` +
        `VALUES ($1, $2, $3, 1) ` +
        `ON CONFLICT ("article_id", "day", "kind") ` +
        `DO UPDATE SET "count" = "help_article_feedback_daily"."count" + 1`,
      [dto.articleId, day, dto.kind],
    );

    return { success: true };
  }

  async getSummary(from?: string, to?: string): Promise<ArticleFeedbackSummary[]> {
    if (from && (!DATE_REGEX.test(from) || isNaN(Date.parse(from)))) {
      throw new BadRequestException('Tham số from không đúng định dạng YYYY-MM-DD');
    }
    if (to && (!DATE_REGEX.test(to) || isNaN(Date.parse(to)))) {
      throw new BadRequestException('Tham số to không đúng định dạng YYYY-MM-DD');
    }

    const rows: any[] = await this.feedbackRepo.query(
      `SELECT ` +
        `"article_id" AS "articleId", ` +
        `COALESCE(SUM(CASE WHEN "kind" = 'up' THEN "count" ELSE 0 END), 0)::int AS "up", ` +
        `COALESCE(SUM(CASE WHEN "kind" = 'down' THEN "count" ELSE 0 END), 0)::int AS "down", ` +
        `COALESCE(SUM("count"), 0)::int AS "total" ` +
      `FROM "help_article_feedback_daily" ` +
      `WHERE ($1::date IS NULL OR "day" >= $1::date) ` +
        `AND ($2::date IS NULL OR "day" <= $2::date) ` +
      `GROUP BY "article_id" ` +
      `ORDER BY "article_id" ASC`,
      [from || null, to || null],
    );

    return rows.map((r) => ({
      articleId: r.articleId,
      up: Number(r.up) || 0,
      down: Number(r.down) || 0,
      total: Number(r.total) || 0,
    }));
  }
}
