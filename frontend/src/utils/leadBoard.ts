export const leadStages = ['NEW', 'CONTACTED', 'QUALIFIED', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type LeadStage = typeof leadStages[number];

interface LeadValue {
    lead_status?: string | null;
    potential_value?: string | number | null;
}

export function groupLeads<T extends LeadValue>(leads: readonly T[]) {
    const columns = leadStages.map(status => ({ status, items: [] as T[], total: 0 }));
    let ungrouped = 0;
    for (const lead of leads) {
        const column = columns.find(c => c.status === (lead.lead_status || 'NEW'));
        if (!column) {
            ungrouped++;
            continue;
        }
        column.items.push(lead);
        const value = Number(lead.potential_value);
        if (Number.isFinite(value)) column.total += value;
    }
    return { columns, ungrouped };
}

// Match daysSinceLastAction on the Sales dashboard.
export function leadIdleDays(lead: { history?: { date?: string }[]; updated_at?: string }, now = Date.now()) {
    const history = lead.history || [];
    const date = history[history.length - 1]?.date || lead.updated_at;
    const elapsed = now - Date.parse(date || '');
    return Number.isFinite(elapsed) ? Math.floor(elapsed / 86400000) : null;
}
