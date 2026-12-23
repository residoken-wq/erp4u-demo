import type {
  HelpArticleRecord,
  KnowledgeVideoRecord,
} from './help-content.types';

export const HELP_CONTENT_PROVIDER = 'HELP_CONTENT_PROVIDER';

export interface PublishedHelpContent {
  version: string;
  articles: HelpArticleRecord[];
  videos: KnowledgeVideoRecord[];
}

export interface HelpContentProvider {
  getPublished(): Promise<PublishedHelpContent>;
}
