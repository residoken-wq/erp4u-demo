export function duplicateProcessMessage(steps: Record<string, unknown>[]) {
    const seen = new Set<number>();
    for (const step of steps) {
        if (!step.process_id) continue;
        const id = Number(step.process_id);
        if (seen.has(id)) {
            return `Công đoạn "${step.step_name || id}" bị lặp trong quy trình. Mỗi công đoạn chỉ xuất hiện một lần.`;
        }
        seen.add(id);
    }
    return '';
}

export function routingPayload(
    steps: Record<string, unknown>[] | null | undefined,
    canViewCost: boolean,
) {
    return (steps ?? []).map(step => {
        if (canViewCost) return step;
        const { cost, ...rest } = step;
        return rest;
    });
}
