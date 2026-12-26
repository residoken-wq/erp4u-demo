type Field = 'terms_content' | 'note';
type Values = Partial<Record<Field, string | null | undefined>>;

export function pickDefaultUpdates(
    current: Values,
    touched: Partial<Record<Field, boolean>>,
    defaults: Values,
): Partial<Record<Field, string>> {
    const updates: Partial<Record<Field, string>> = {};
    for (const name of ['terms_content', 'note'] as const) {
        const value = defaults[name];
        if (!touched[name] && !current[name] && typeof value === 'string' && value.trim()) {
            updates[name] = value;
        }
    }
    return updates;
}
