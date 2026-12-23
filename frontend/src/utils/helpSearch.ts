import type { PackageKey } from '../config/packages';
import type { HelpTopic, KnowledgeVideoItem, RoleCategory } from '../data/help/types';
import { hasPermission, type UserWithPermissions } from './permissions.ts';

export interface HelpSearchContext {
    isPackageEnabled: (pkg: PackageKey) => boolean;
    user?: UserWithPermissions | null;
}

export function normalizeHelpSearch(value: string): string {
    return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
        .replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
}

export function canViewHelpTopic(topic: HelpTopic, ctx: HelpSearchContext): boolean {
    return (!topic.packages?.length || topic.packages.some(ctx.isPackageEnabled))
        && (!topic.permissions?.length || topic.permissions.some(
            ({ module, orModule, action }) => hasPermission(ctx.user, module, action)
                || (orModule !== undefined && hasPermission(ctx.user, orModule, action))
        ))
        && (topic.status !== 'draft' || hasPermission(ctx.user, 'SYSTEM', 'update'));
}

export function searchHelpTopics(topics: readonly HelpTopic[], query: string, ctx: HelpSearchContext): HelpTopic[] {
    const visible = topics.filter(topic => canViewHelpTopic(topic, ctx));
    const normalized = normalizeHelpSearch(query);
    if (!normalized) return visible;

    const words = normalized.split(' ');
    return visible.map(topic => {
        const fields = [
            [topic.title],
            [topic.id, ...topic.tags],
            [topic.summary],
            (topic.steps ?? []).flatMap(step => [
                step.title,
                ...(typeof step.description === 'string' ? [step.description] : []),
                ...(step.table ? [step.table.caption ?? '', ...step.table.columns, ...step.table.rows.flat()] : [])
            ])
        ].map(group => group.map(normalizeHelpSearch));
        const ranks = words.map(word => fields.findIndex(group => group.some(value => value.includes(word))));
        if (ranks.includes(-1)) return { topic, score: -1 };

        // One match in a higher tier outweighs all matches in lower tiers.
        const base = words.length + 1;
        const score = ranks.reduce((sum, rank) => sum + base ** (3 - rank), 0);
        return { topic, score };
    }).filter(result => result.score >= 0)
        .sort((a, b) => b.score - a.score)
        .map(result => result.topic);
}

export function resolveHelpTopic(topics: readonly HelpTopic[], id: string, ctx: HelpSearchContext): HelpTopic | undefined {
    const topic = topics.find(item => item.id === id) ?? topics.find(item => item.legacyId === id);
    return topic && canViewHelpTopic(topic, ctx) ? topic : undefined;
}

export function searchKnowledgeMedia(
    items: readonly KnowledgeVideoItem[],
    query: string,
    category: RoleCategory,
    canViewTopic?: (id: string) => boolean
): KnowledgeVideoItem[] {
    const words = normalizeHelpSearch(query).split(' ');
    return items.filter(item => {
        if (item.topicId && canViewTopic && !canViewTopic(item.topicId)) return false;
        if (category !== 'ALL' && item.category !== category) return false;
        const fields = [item.title, item.description, ...item.keySteps].map(normalizeHelpSearch);
        return words.every(word => fields.some(value => value.includes(word)));
    });
}

export function getRelatedHelpTopics(topic: HelpTopic, topics: readonly HelpTopic[], ctx: HelpSearchContext): HelpTopic[] {
    const seen = new Set([topic.id]);
    const related: HelpTopic[] = [];
    for (const id of [...(topic.related ?? []), ...(topic.relatedTopics ?? [])]) {
        const match = resolveHelpTopic(topics, id, ctx);
        if (match && !seen.has(match.id)) {
            seen.add(match.id);
            related.push(match);
        }
    }
    return related;
}

export function helpArticlePath(id: string): string {
    return `/help/${encodeURIComponent(id)}`;
}

export function getHelpArticleRequest(
    topics: readonly HelpTopic[],
    articleId: string | undefined,
    search: string,
    hash: string,
    ctx: HelpSearchContext,
) {
    const requestedId = articleId ?? new URLSearchParams(search).get('article');
    const topic = requestedId === null ? undefined : resolveHelpTopic(topics, requestedId, ctx);
    return {
        requestedId,
        topic,
        redirect: topic && topic.id !== articleId ? helpArticlePath(topic.id) + hash : undefined,
    };
}
