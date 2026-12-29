/** Cleanup invalidates callbacks even when the transport ignores abort. */
export function loadEmailCustomer<T>(
    id: number,
    get: (id: number, signal: AbortSignal) => Promise<T>,
    apply: (customer: T) => void,
    onError: () => void,
) {
    const controller = new AbortController();
    const { signal } = controller;
    get(id, signal).then(
        customer => { if (!signal.aborted) apply(customer); },
        () => { if (!signal.aborted) onError(); },
    );
    return () => controller.abort();
}
