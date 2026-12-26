export function isCurrentRequest(turn: number, current: number): boolean {
    return turn === current;
}

type Order = { id: number | string };

export function orderLoadFailure(order: Order | null, status?: number) {
    if (order) return 'message';
    return status === 404 ? 'notfound' : status === 403 ? 'forbidden' : 'error';
}

export function matchesOrderRoute(route: string, order?: (Order & { order_code?: string }) | null): boolean {
    if (!route || order?.id == null) return false;
    return Number.isNaN(Number(route))
        ? order.order_code === route
        : Number(order.id) === Number(route);
}

export function isCurrentOrderRequest(session: number, activeSession: number, turn: number, latest: number) {
    return isCurrentRequest(session, activeSession) && isCurrentRequest(turn, latest);
}

export function refreshOrder<T extends Order>(
    open: T | null, requestedId: Order['id'], response: T | null,
): T | null {
    return requestedId != null && open?.id === requestedId && response?.id === requestedId
        ? response : open;
}
