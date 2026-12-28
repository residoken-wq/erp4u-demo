// Only share concurrent reads. A mutation must start a fresh request even
// when the previous read has not settled yet.
export function pendingRequest<T>(read: () => Promise<T>, scope: () => string | null) {
  let active: { session: string; promise: Promise<T> } | undefined;
  return (refresh = false): Promise<T> => {
    const session = scope();
    if (!session) {
      active = undefined;
      return read();
    }
    if (!refresh && active?.session === session) return active.promise;
    const promise = read().finally(() => {
      if (active?.promise === promise) active = undefined;
    });
    active = { session, promise };
    return promise;
  };
}
