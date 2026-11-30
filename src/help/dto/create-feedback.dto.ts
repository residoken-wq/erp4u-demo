import { IsIn, IsNotEmpty, IsString, Matches } from 'class-validator';

export const ARTICLE_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export class CreateFeedbackDto {
  @IsNotEmpty({ message: 'articleId is required' })
  @IsString({ message: 'articleId must be a string' })
  @Matches(ARTICLE_ID_REGEX, {
    message: 'articleId must match regex ^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$',
  })
  articleId: string;

  @IsNotEmpty({ message: 'kind is required' })
  @IsIn(['up', 'down'], {
    message: "kind must be either 'up' or 'down'",
  })
  kind: 'up' | 'down';
}
