import type { HelpTopic } from '../data/help/types';

export function getHelpSections(topic: Pick<HelpTopic, 'id' | 'steps'>) {
    return (topic.steps ?? []).map((step, index) => ({
        step,
        anchor: `help-${encodeURIComponent(topic.id)}-step-${index + 1}`,
    }));
}

export function getHelpSectionAnchor(topic: Pick<HelpTopic, 'id' | 'steps'>, hash: string) {
    const sections = getHelpSections(topic);
    const legacyStep = /^#help-step-([1-9]\d*)$/.exec(hash);
    if (legacyStep) return sections[Number(legacyStep[1]) - 1]?.anchor;
    return sections.find(({ anchor }) => hash === `#${encodeURIComponent(anchor)}`)?.anchor;
}
