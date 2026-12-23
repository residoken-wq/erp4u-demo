export const HELP_CONTENT_SCHEMA_VERSION = 1 as const;

export const HELP_ROLE_CATEGORIES = [
  'ALL',
  'SALES',
  'PRODUCTION',
  'INVENTORY',
  'FINANCE',
  'HR',
  'DESIGN',
] as const;

export type RoleCategory = (typeof HELP_ROLE_CATEGORIES)[number];

export const HELP_ARTICLE_TYPES = [
  'howto',
  'tutorial',
  'reference',
  'explanation',
  'process',
  'troubleshooting',
] as const;

export type HelpArticleType = (typeof HELP_ARTICLE_TYPES)[number];

export const HELP_ARTICLE_STATUSES = ['draft', 'review', 'approved'] as const;

export type HelpArticleStatus = (typeof HELP_ARTICLE_STATUSES)[number];

export const HELP_VIDEO_LEVELS = ['Cơ bản', 'Trung cấp', 'Nâng cao'] as const;

export type HelpVideoLevel = (typeof HELP_VIDEO_LEVELS)[number];

export type HelpPermAction = 'view' | 'create' | 'update' | 'delete';

export interface HelpStepRecord {
  title: string;
  description: string;
  table?: { caption?: string; columns: string[]; rows: string[][] };
  icon?: string;
  tip?: string;
  warning?: string;
  image?: string;
}

export interface HelpDeepLinkRecord {
  label: string;
  path: string;
  fallbackPath?: string;
}

export interface HelpArticlePermissionRecord {
  module: string;
  orModule?: string;
  action: HelpPermAction;
}

export interface HelpArticleRecord {
  id: string;
  legacyId?: string;
  title: string;
  category: RoleCategory;
  categoryName: string;
  tags: string[];
  summary: string;
  estimatedReadTime: string;
  updatedAt: string;
  isNew?: boolean;
  isFeatured?: boolean;
  youtubeId?: string;
  videoUrl?: string;
  steps?: HelpStepRecord[];
  deepLink?: HelpDeepLinkRecord;
  relatedTopics?: string[];
  // metadata (tuỳ chọn như HelpTopic hiện tại)
  type?: HelpArticleType | string;
  packages?: string[];
  permissions?: HelpArticlePermissionRecord[];
  audience?: string[];
  verifiedAt?: { sha: string; date: string };
  evidence?: string[];
  related?: string[];
  status?: HelpArticleStatus;
}

export interface KnowledgeVideoRecord {
  id: string;
  title: string;
  category: RoleCategory;
  categoryName: string;
  description: string;
  youtubeId?: string;
  videoUrl?: string;
  duration: string;
  thumbnailUrl?: string;
  level: HelpVideoLevel;
  badge?: string;
  keySteps: string[];
  deepLink?: {
    label: string;
    path: string;
  };
  topicId?: string;
}

export interface HelpContentDocument {
  schemaVersion: typeof HELP_CONTENT_SCHEMA_VERSION;
  generatedFrom: string;
  articles: HelpArticleRecord[];
  videos: KnowledgeVideoRecord[];
}
