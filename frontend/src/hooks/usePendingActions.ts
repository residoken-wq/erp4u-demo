import { useRef, useState } from 'react';

export default function usePendingActions<Key extends string | number>() {
    const active = useRef(new Map<Key, string>());
    const [pending, setPending] = useState<ReadonlyMap<Key, string>>(new Map());

    function start(key: Key, action = 'submit') {
        // Acquire the lock synchronously, including clicks before React renders again.
        if (active.current.has(key)) return false;
        active.current.set(key, action);
        setPending(new Map(active.current));
        return true;
    }

    function finish(key: Key) {
        active.current.delete(key);
        setPending(new Map(active.current));
    }

    return { pending, start, finish };
}
