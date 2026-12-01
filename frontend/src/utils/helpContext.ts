import { matchPath } from 'react-router-dom';
import type { HelpTopic } from '../data/help/types';
import { canViewHelpTopic, type HelpSearchContext } from './helpSearch.ts';

const typeOrder = ['howto', 'process', 'troubleshooting'] as const;

function typeRank(type: HelpTopic['type']): number {
    const index = typeOrder.findIndex(ranked => ranked === type);
    return index === -1 ? typeOrder.length : index;
}

export function getContextHelp(
    pathname: string,
    topics: readonly HelpTopic[],
    ctx: HelpSearchContext,
    limit = 5
): HelpTopic[] {
    const path = pathname.split(/[?#]/, 1)[0];
    return topics.filter(topic => {
        const pattern = topic.deepLink?.path.split(/[?#]/, 1)[0];
        return Boolean(pattern && matchPath(pattern, path) && canViewHelpTopic(topic, ctx));
    }).sort((a, b) => typeRank(a.type) - typeRank(b.type) || a.id.localeCompare(b.id))
        .slice(0, limit);
}
