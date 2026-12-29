export function selectFinanceTab(requested: string | null, visible: readonly string[]) {
    return requested && visible.includes(requested) ? requested : visible[0];
}
