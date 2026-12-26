export function isCurrentRequest(turn: number, current: number): boolean {
    return turn === current;
}

type Order = { id: number | string };

export function refreshOrder<T extends Order>(
    open: T | null, requestedId: Order['id'], response: T | null,
): T | null {
    return requestedId != null && open?.id === requestedId && response?.id === requestedId
        ? response : open;
}
