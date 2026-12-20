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
