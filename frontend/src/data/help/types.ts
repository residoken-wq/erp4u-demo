import type React from 'react';
import type { PackageKey } from '../../config/packages';
// Khớp src/auth/permission-catalog.ts PermAction (test helpArticles đối chiếu với catalog thật)
export type PermAction = 'view' | 'create' | 'update' | 'delete';

export type RoleCategory = 'ALL' | 'SALES' | 'PRODUCTION' | 'INVENTORY' | 'FINANCE' | 'HR' | 'DESIGN';

export interface HelpStep {
    title: string;
    description: React.ReactNode | string;
    table?: { caption?: string; columns: string[]; rows: string[][] };
    icon?: string;
    tip?: string;
    warning?: string;
    image?: string;
}

interface HelpTopicContent {
    legacyId?: string;
    id: string;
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
    steps?: HelpStep[];
    contentRenderer?: () => React.ReactNode;
    deepLink?: {
        label: string;
        path: string;
        /** List page to open when the context route needs a record ID. */
        fallbackPath?: string;
    };
    relatedTopics?: string[];
}

interface HelpArticleMetadata {
    type: 'howto' | 'tutorial' | 'reference' | 'explanation' | 'process' | 'troubleshooting';
    packages: PackageKey[];
    /** Either module can grant the same action when orModule is set. */
    permissions: { module: string; orModule?: string; action: PermAction }[];
    audience: string[];
    verifiedAt: { sha: string; date: string };
    evidence: string[];
    related: string[];
}

export type HelpTopic = HelpTopicContent & (
    | (Partial<HelpArticleMetadata> & { status?: undefined })
    | (HelpArticleMetadata & { status: 'draft' | 'review' | 'approved' })
);

export interface KnowledgeVideoItem {
    id: string;
    title: string;
    category: RoleCategory;
    categoryName: string;
    description: string;
    youtubeId?: string; // YouTube video ID (e.g. "dQw4w9WgXcQ")
    videoUrl?: string;   // Full URL or embed URL
    duration: string;
    thumbnailUrl?: string;
    level: 'Cơ bản' | 'Trung cấp' | 'Nâng cao';
    badge?: string;
    keySteps: string[];
    deepLink?: {
        label: string;
        path: string;
    };
    topicId?: string;
}

export interface ChangelogModule {
    name: string;
    tag?: string;
    highlights: string[];
    deepLink?: {
        label: string;
        path: string;
    };
}

export interface ChangelogItem {
    id: string;
    date: string;
    title: string;
    tag: string;
    tagColor: string;
    isLatest?: boolean;
    modules: ChangelogModule[];
}

export interface FAQItem {
    id: string;
    category: RoleCategory;
    question: string;
    answer: string;
    relatedTopicId?: string;
    deepLink?: {
        label: string;
        path: string;
    };
}
